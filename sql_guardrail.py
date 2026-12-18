from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Optional


class SQLGuardrailError(ValueError):
    pass


@dataclass(frozen=True)
class ValidationResult:
    is_valid: bool
    sanitized_sql: str
    reason: str
    statement_type: Optional[str] = None


@dataclass(frozen=True)
class _Token:
    kind: str
    value: str
    start: int
    end: int
    upper: str = ""


_ALWAYS_BLOCKED_KEYWORDS: frozenset[str] = frozenset(
    {
        "INSERT",
        "UPDATE",
        "DELETE",
        "MERGE",
        "UPSERT",
        "LOAD",
        "CREATE",
        "DROP",
        "ALTER",
        "RENAME",
        "GRANT",
        "REVOKE",
        "EXEC",
        "EXECUTE",
        "CALL",
        "PREPARE",
        "DEALLOCATE",
        "HANDLER",
        "DO",
        "SIGNAL",
        "RESIGNAL",
        "INTO",
        "OUTFILE",
        "DUMPFILE",
        "LOCK",
        "UNLOCK",
        "NOWAIT",
        "USE",
        "SHOW",
        "DESCRIBE",
        "EXPLAIN",
        "BEGIN",
        "COMMIT",
        "ROLLBACK",
        "SAVEPOINT",
        "FLUSH",
        "RESET",
        "PURGE",
        "KILL",
        "SHUTDOWN",
        "RESTART",
        "INSTALL",
        "UNINSTALL",
        "IMPORT",
        "EXPORT",
        "BACKUP",
        "RESTORE",
        "REPAIR",
        "OPTIMIZE",
        "ANALYZE",
        "CHECKSUM",
        "BINLOG",
        "CLONE",
        "XA",
    }
)

_FUNCTION_ONLY_KEYWORDS: frozenset[str] = frozenset({"REPLACE", "TRUNCATE"})

_DANGEROUS_FUNCTIONS: frozenset[str] = frozenset(
    {
        "LOAD_FILE",
        "SLEEP",
        "BENCHMARK",
        "GET_LOCK",
        "RELEASE_LOCK",
        "RELEASE_ALL_LOCKS",
        "IS_FREE_LOCK",
        "IS_USED_LOCK",
        "SYS_EXEC",
        "SYS_EVAL",
        "SYS_GET",
        "SYS_SET",
        "MASTER_POS_WAIT",
        "SOURCE_POS_WAIT",
        "WAIT_FOR_EXECUTED_GTID_SET",
        "WAIT_UNTIL_SQL_THREAD_AFTER_GTIDS",
    }
)

_SYSTEM_SCHEMAS: frozenset[str] = frozenset(
    {
        "mysql",
        "information_schema",
        "performance_schema",
        "sys",
        "ndbinfo",
    }
)

_MULTI_CHAR_OPS: tuple[str, ...] = (
    "<=>",
    "->>",
    "->",
    "<=",
    ">=",
    "!=",
    "<>",
    "<<",
    ">>",
    "||",
    "&&",
)

_SINGLE_CHAR_OPS: frozenset[str] = frozenset("+-*/%=<>!~&|^")

_NUMBER_RE = re.compile(
    r"(?:0[xX][0-9A-Fa-f]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)"
)
_WORD_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_$]*")


def clean_sql_output(raw_sql: str) -> str:
    if not isinstance(raw_sql, str):
        raise SQLGuardrailError("SQL query must be a string.")

    stripped = raw_sql.strip()
    if not stripped.startswith("```"):
        return stripped

    first_newline = stripped.find("\n")
    if first_newline == -1 or not stripped.endswith("```"):
        return stripped

    header = stripped[:first_newline].strip()
    lang_tag = header[3:].strip()
    if lang_tag and not lang_tag.replace("-", "").replace("_", "").isalnum():
        return stripped

    body = stripped[first_newline + 1 : -3]
    if "```" in body:
        return stripped

    return body.strip()


def _scan_quoted(
    sql: str,
    start: int,
    quote: str,
    *,
    allow_backslash_escape: bool,
    label: str,
) -> tuple[str, int]:
    i = start + 1
    n = len(sql)
    chars: list[str] = []

    while i < n:
        ch = sql[i]
        if ch == "\x00":
            raise SQLGuardrailError("Null bytes are not allowed in SQL queries.")
        if allow_backslash_escape and ch == "\\":
            if i + 1 >= n:
                raise SQLGuardrailError(f"Unclosed {label} in SQL query.")
            chars.append(sql[i : i + 2])
            i += 2
            continue
        if ch == quote:
            if i + 1 < n and sql[i + 1] == quote:
                chars.append(quote)
                i += 2
                continue
            return "".join(chars), i + 1
        chars.append(ch)
        i += 1

    raise SQLGuardrailError(f"Unclosed {label} in SQL query.")


def _tokenize_sql(sql: str) -> tuple[list[_Token], list[tuple[int, int]]]:
    tokens: list[_Token] = []
    comment_spans: list[tuple[int, int]] = []
    i = 0
    n = len(sql)

    while i < n:
        ch = sql[i]

        if ch == "\x00":
            raise SQLGuardrailError("Null bytes are not allowed in SQL queries.")
        if ord(ch) < 32 and ch not in ("\t", "\n", "\r"):
            raise SQLGuardrailError("Unexpected control character in SQL query.")

        if ch.isspace():
            i += 1
            continue

        if ch == "#":
            start = i
            while i < n and sql[i] != "\n":
                i += 1
            comment_spans.append((start, i))
            continue

        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            if i + 2 == n or sql[i + 2].isspace():
                start = i
                while i < n and sql[i] != "\n":
                    i += 1
                comment_spans.append((start, i))
                continue

        if ch == "/" and i + 1 < n and sql[i + 1] == "*":
            if i + 2 < n and sql[i + 2] == "!":
                raise SQLGuardrailError(
                    "MySQL executable comments (/*! ... */) are not allowed."
                )
            if i + 2 < n and sql[i + 2] == "+":
                raise SQLGuardrailError(
                    "SQL optimizer hint comments (/*+ ... */) are not allowed."
                )
            close = sql.find("*/", i + 2)
            if close == -1:
                raise SQLGuardrailError("Unclosed block comment in SQL query.")
            if "\x00" in sql[i : close + 2]:
                raise SQLGuardrailError("Null bytes are not allowed in SQL queries.")
            comment_spans.append((i, close + 2))
            i = close + 2
            continue

        if ch == "'":
            _, end = _scan_quoted(
                sql, i, "'", allow_backslash_escape=True, label="single-quoted string"
            )
            tokens.append(_Token("STRING", sql[i:end], i, end))
            i = end
            continue

        if ch == '"':
            _, end = _scan_quoted(
                sql, i, '"', allow_backslash_escape=True, label="double-quoted literal"
            )
            tokens.append(_Token("DQUOTE", sql[i:end], i, end))
            i = end
            continue

        if ch == "`":
            inner, end = _scan_quoted(
                sql, i, "`", allow_backslash_escape=False, label="backtick identifier"
            )
            if not inner:
                raise SQLGuardrailError("Empty backtick identifier is not allowed.")
            tokens.append(_Token("BACKTICK", inner, i, end))
            i = end
            continue

        if ch == "@":
            raise SQLGuardrailError(
                "Session and system variables (@ / @@) are not allowed."
            )
        if ch == ":" and i + 1 < n and sql[i + 1] == "=":
            raise SQLGuardrailError("Assignment operator (:=) is not allowed.")

        if ch == ";":
            tokens.append(_Token("SEMI", ";", i, i + 1))
            i += 1
            continue
        if ch == "(":
            tokens.append(_Token("LPAREN", "(", i, i + 1))
            i += 1
            continue
        if ch == ")":
            tokens.append(_Token("RPAREN", ")", i, i + 1))
            i += 1
            continue
        if ch == ",":
            tokens.append(_Token("COMMA", ",", i, i + 1))
            i += 1
            continue
        if ch == ".":
            tokens.append(_Token("DOT", ".", i, i + 1))
            i += 1
            continue

        matched_op = next(
            (op for op in _MULTI_CHAR_OPS if sql.startswith(op, i)), None
        )
        if matched_op is not None:
            end = i + len(matched_op)
            tokens.append(_Token("OP", matched_op, i, end))
            i = end
            continue

        if ch in _SINGLE_CHAR_OPS:
            tokens.append(_Token("OP", ch, i, i + 1))
            i += 1
            continue

        if ch.isdigit():
            match = _NUMBER_RE.match(sql, i)
            if match is None:
                raise SQLGuardrailError(f"Malformed numeric literal near index {i}.")
            end = match.end()
            tokens.append(_Token("NUMBER", sql[i:end], i, end))
            i = end
            continue

        if ch.isalpha() or ch == "_":
            match = _WORD_RE.match(sql, i)
            assert match is not None
            raw_word = match.group(0)
            end = match.end()
            tokens.append(_Token("WORD", raw_word, i, end, upper=raw_word.upper()))
            i = end
            continue

        raise SQLGuardrailError(
            f"Unexpected character {ch!r} outside quotes/backticks in SQL query."
        )

    return tokens, comment_spans


def _build_sanitized_sql(
    sql: str,
    comment_spans: list[tuple[int, int]],
    exclude_from: Optional[int],
) -> str:
    limit = exclude_from if exclude_from is not None else len(sql)
    chunks: list[str] = []
    pos = 0

    for cs, ce in comment_spans:
        if cs >= limit:
            break
        chunks.append(sql[pos:cs])
        chunks.append(" ")
        pos = min(ce, limit)

    chunks.append(sql[pos:limit])
    return "".join(chunks).strip()


def _check_balanced_parens(tokens: list[_Token]) -> None:
    depth = 0
    for tok in tokens:
        if tok.kind == "LPAREN":
            depth += 1
        elif tok.kind == "RPAREN":
            depth -= 1
            if depth < 0:
                raise SQLGuardrailError(
                    "Unbalanced closing parenthesis ')' in SQL query."
                )
    if depth != 0:
        raise SQLGuardrailError("Unbalanced opening parenthesis '(' in SQL query.")


def _find_matching_rparen(tokens: list[_Token], lparen_idx: int, end: int) -> int:
    depth = 0
    for idx in range(lparen_idx, end):
        if tokens[idx].kind == "LPAREN":
            depth += 1
        elif tokens[idx].kind == "RPAREN":
            depth -= 1
            if depth == 0:
                return idx
    raise SQLGuardrailError("Unbalanced opening parenthesis '(' in SQL query.")


def _check_forbidden_tokens(
    tokens: list[_Token], *, block_system_schemas: bool
) -> None:
    total = len(tokens)
    for idx, tok in enumerate(tokens):
        prev_tok = tokens[idx - 1] if idx > 0 else None
        next_tok = tokens[idx + 1] if idx + 1 < total else None

        if block_system_schemas and tok.kind in ("WORD", "BACKTICK"):
            if next_tok is not None and next_tok.kind == "DOT":
                schema_name = tok.value.lower()
                if schema_name in _SYSTEM_SCHEMAS:
                    raise SQLGuardrailError(
                        f"Access to system schema '{schema_name}' is not allowed."
                    )

        if tok.kind != "WORD":
            continue

        kw = tok.upper

        if kw in _ALWAYS_BLOCKED_KEYWORDS:
            raise SQLGuardrailError(f"Blocked SQL keyword '{kw}' is not allowed.")

        if kw in _FUNCTION_ONLY_KEYWORDS:
            if next_tok is None or next_tok.kind != "LPAREN":
                raise SQLGuardrailError(
                    f"Blocked SQL statement keyword '{kw}' is not allowed."
                )

        if kw == "SET":
            is_charset_cast = (
                prev_tok is not None
                and prev_tok.kind == "WORD"
                and prev_tok.upper == "CHARACTER"
            )
            if not is_charset_cast:
                raise SQLGuardrailError("Blocked SQL keyword 'SET' is not allowed.")

        if kw == "FOR":
            if (
                next_tok is not None
                and next_tok.kind == "WORD"
                and next_tok.upper in ("UPDATE", "SHARE")
            ):
                raise SQLGuardrailError(
                    f"Locking read clause 'FOR {next_tok.upper}' is not allowed."
                )

        if kw in _DANGEROUS_FUNCTIONS:
            if next_tok is not None and next_tok.kind == "LPAREN":
                raise SQLGuardrailError(
                    f"Dangerous SQL function '{kw}()' is not allowed."
                )


def _validate_single_branch(tokens: list[_Token], start: int, end: int) -> None:
    if start >= end:
        raise SQLGuardrailError("Empty query branch in SQL query.")

    first = tokens[start]
    if first.kind == "LPAREN":
        close_idx = _find_matching_rparen(tokens, start, end)
        _validate_query_expression(tokens, start + 1, close_idx)
        if close_idx + 1 < end:
            trailing = tokens[close_idx + 1]
            if trailing.kind != "WORD" or trailing.upper not in (
                "ORDER",
                "LIMIT",
                "OFFSET",
            ):
                raise SQLGuardrailError(
                    f"Unexpected token '{trailing.value}' after parenthesized SELECT."
                )
        return

    if first.kind != "WORD" or first.upper != "SELECT":
        raise SQLGuardrailError(
            f"Only read-only SELECT (or WITH ... SELECT) queries are allowed; "
            f"got '{first.value}'."
        )


def _parse_with_header(tokens: list[_Token], start: int, end: int) -> int:
    idx = start + 1
    if idx < end and tokens[idx].kind == "WORD" and tokens[idx].upper == "RECURSIVE":
        idx += 1

    while idx < end:
        if tokens[idx].kind not in ("WORD", "BACKTICK"):
            raise SQLGuardrailError("Expected CTE name after WITH.")
        idx += 1

        if idx < end and tokens[idx].kind == "LPAREN":
            idx = _find_matching_rparen(tokens, idx, end) + 1

        if idx >= end or tokens[idx].kind != "WORD" or tokens[idx].upper != "AS":
            raise SQLGuardrailError("Expected 'AS' in CTE definition.")
        idx += 1

        if idx >= end or tokens[idx].kind != "LPAREN":
            raise SQLGuardrailError("Expected '(' after 'AS' in CTE definition.")
        close_idx = _find_matching_rparen(tokens, idx, end)
        _validate_query_expression(tokens, idx + 1, close_idx)
        idx = close_idx + 1

        if idx < end and tokens[idx].kind == "COMMA":
            idx += 1
            continue
        break

    if idx >= end:
        raise SQLGuardrailError(
            "WITH clause must be followed by a read-only SELECT query."
        )
    return idx


def _validate_query_expression(
    tokens: list[_Token], start: int, end: int, *, allow_with: bool = True
) -> str:
    if start >= end:
        raise SQLGuardrailError("SQL query is empty.")

    if tokens[start].kind == "WORD" and tokens[start].upper == "WITH":
        if not allow_with:
            raise SQLGuardrailError("Unexpected nested WITH keyword.")
        main_start = _parse_with_header(tokens, start, end)
        _validate_query_expression(tokens, main_start, end, allow_with=False)
        return "WITH"

    depth = 0
    branch_start = start
    idx = start
    while idx < end:
        tok = tokens[idx]
        if tok.kind == "LPAREN":
            depth += 1
        elif tok.kind == "RPAREN":
            depth -= 1
        elif (
            depth == 0
            and tok.kind == "WORD"
            and tok.upper in ("UNION", "INTERSECT", "EXCEPT")
        ):
            _validate_single_branch(tokens, branch_start, idx)
            idx += 1
            if (
                idx < end
                and tokens[idx].kind == "WORD"
                and tokens[idx].upper in ("ALL", "DISTINCT")
            ):
                idx += 1
            branch_start = idx
            continue
        idx += 1

    _validate_single_branch(tokens, branch_start, end)
    return "SELECT"


def validate_sql(
    sql: str,
    *,
    allow_trailing_semicolon: bool = True,
    block_system_schemas: bool = True,
    strip_markdown: bool = True,
) -> str:
    if not isinstance(sql, str):
        raise SQLGuardrailError("SQL query must be a non-empty string.")

    cleaned = clean_sql_output(sql) if strip_markdown else sql.strip()
    if not cleaned:
        raise SQLGuardrailError("SQL query is empty.")

    tokens, comment_spans = _tokenize_sql(cleaned)
    if not tokens:
        raise SQLGuardrailError("SQL query is empty.")

    semi_indices = [idx for idx, tok in enumerate(tokens) if tok.kind == "SEMI"]
    exclude_from: Optional[int] = None
    if semi_indices:
        if semi_indices[0] == 0 and len(semi_indices) == 1:
            raise SQLGuardrailError("SQL query is empty.")
        if len(semi_indices) > 1 or semi_indices[0] != len(tokens) - 1:
            raise SQLGuardrailError(
                "Multiple SQL statements are not allowed; only a single read-only query is permitted."
            )
        if not allow_trailing_semicolon:
            raise SQLGuardrailError("Trailing semicolons are not allowed.")
        exclude_from = tokens.pop().start

    if not tokens:
        raise SQLGuardrailError("SQL query is empty.")

    _check_balanced_parens(tokens)
    _check_forbidden_tokens(tokens, block_system_schemas=block_system_schemas)
    _validate_query_expression(tokens, 0, len(tokens))

    sanitized = _build_sanitized_sql(cleaned, comment_spans, exclude_from)
    if not sanitized:
        raise SQLGuardrailError("SQL query is empty.")
    return sanitized


def check_sql(
    sql: str,
    *,
    allow_trailing_semicolon: bool = True,
    block_system_schemas: bool = True,
    strip_markdown: bool = True,
) -> ValidationResult:
    try:
        sanitized = validate_sql(
            sql,
            allow_trailing_semicolon=allow_trailing_semicolon,
            block_system_schemas=block_system_schemas,
            strip_markdown=strip_markdown,
        )
    except SQLGuardrailError as exc:
        return ValidationResult(
            is_valid=False,
            sanitized_sql="",
            reason=str(exc),
            statement_type=None,
        )

    stmt_type = "WITH" if sanitized.lstrip("(").upper().startswith("WITH") else "SELECT"
    return ValidationResult(
        is_valid=True,
        sanitized_sql=sanitized,
        reason="Query passed read-only SQL guardrail.",
        statement_type=stmt_type,
    )


def is_safe_sql(sql: str) -> bool:
    return check_sql(sql).is_valid


if __name__ == "__main__":
    sample_cases: list[tuple[str, bool, str]] = [
        (
            "Simple showroom SELECT with backticks",
            True,
            "SELECT Car_Name, Company, `Price($)`, `Power(HP)` FROM cars ORDER BY `Price($)` DESC LIMIT 5;",
        ),
        (
            "JOIN + aggregate + CTE",
            True,
            """
            WITH paid_orders AS (
                SELECT o.Order_Id, o.Employee_Id, p.Amount
                FROM orders o
                JOIN payments p ON o.Order_Id = p.Order_Id
                WHERE p.Status = 'Paid'
            )
            SELECT e.Employee_Name, SUM(po.Amount) AS total_paid
            FROM paid_orders po
            JOIN employees e ON po.Employee_Id = e.Employee_Id
            GROUP BY e.Employee_Name
            """,
        ),
        (
            "Email string containing @ inside quotes",
            True,
            "SELECT Customer_name, City FROM customers WHERE Email = 'rahul.sharma@gmail.com'",
        ),
        (
            "Block DROP TABLE",
            False,
            "DROP TABLE cars;",
        ),
        (
            "Block multi-statement injection",
            False,
            "SELECT * FROM cars; DELETE FROM orders;",
        ),
        (
            "Block INTO OUTFILE",
            False,
            "SELECT * FROM customers INTO OUTFILE '/tmp/customers.csv'",
        ),
        (
            "Block WITH ... DELETE",
            False,
            "WITH target AS (SELECT Order_Id FROM orders) DELETE FROM orders WHERE Order_Id IN (SELECT Order_Id FROM target)",
        ),
        (
            "Block SLEEP() DoS",
            False,
            "SELECT SLEEP(5)",
        ),
        (
            "Block MySQL executable comment",
            False,
            "SELECT 1 /*!50000 UNION SELECT Password FROM mysql.user */",
        ),
        (
            "Block system schema access",
            False,
            "SELECT table_name FROM information_schema.tables",
        ),
    ]

    failures = 0
    for label, expected_valid, query in sample_cases:
        res = check_sql(query)
        passed = res.is_valid == expected_valid
        status = "PASS" if passed else "FAIL"
        outcome = "ALLOWED" if res.is_valid else f"BLOCKED ({res.reason})"
        print(f"[{status}] {label}: {outcome}")
        if not passed:
            failures += 1

    raise SystemExit(1 if failures else 0)
