import type { ChatMessageMode, Language } from '@/types/query'

export type ReplyLanguage = 'en' | 'hi' | 'hinglish'

const DEVANAGARI_RE = /[\u0900-\u097F]/

const HINGLISH_TOKEN_RE =
  /\b(hinglish|baat|kare|karen|karo|kya|kaise|kaisa|kaisi|batao|bataiye|aur|acha|accha|thik|theek|samajh|samjhe|samjha|bolo|bol|mein|haan|nahi|nhi|bhai|yaar|hoon|hai|hain|kar|sakte|shukriya|dhanyavaad|namaste|namaskar|aap|tum|kaun|haal|badhiya|chal|raha|rahi|madad|chahiye|dekhna|pooch|karna|sahi)\b|\b(hinglish|hindi|english)\s+me\b/i

const SQL_DOMAIN_EN_RE =
  /\b(sale|sales|sell|selling|sold|revenue|earnings|income|profit|margin|loss|gst|tax|invoice|invoices|bill|billing|order|orders|payment|payments|amount|emi|upi|paid|pending|dues|due|fee|fees|tuition|scholarship|college|colleges|student|students|faculty|attendance|department|departments|semester|course|courses|pharmacy|medicine|medicines|drug|drugs|batch|expiry|expired|wholesale|retail|store|branch|product|products|sku|item|items|stock|inventory|warehouse|supplier|suppliers|vendor|vendors|purchase|purchases|category|categories|region|city|state|customer|customers|client|clients|employee|employees|staff|salary|salaries|role|roles|team|teams|individual|individuals|member|members|person|people|group|groups|participant|participants|player|players|price|prices|cost|quantity|qty|row|rows|record|records|entry|entries|top|bottom|highest|lowest|most|least|expensive|cheapest|fastest|average|avg|sum|total|count|list|compare|comparison|trend|trends|month|monthly|quarter|quarterly|year|yearly|daily|weekly|date|share|percent|percentage|distribution|breakdown|summary|summarize|sql|select|query|queries|table|tables|chart|charts|graph|graphs|bar|line|pie|database|schema|report|metrics|csv|excel|sheet|car|cars|showroom|indore|bugatti|ferrari|drop|delete|truncate|insert|update|alter|create|replace|grant|revoke|exec|execute|outfile|dumpfile)\b|\b(how\s+many|how\s+much|are\s+there|is\s+there)\b/i

const SQL_DOMAIN_HI_RE =
  /(बिक्री|रेवेन्यू|कमाई|मुनाफ़ा|खर्च|पेमेंट|भुगतान|बकाया|फीस|छात्र|कॉलेज|दवा|फार्मेसी|स्टॉक|इन्वेंटरी|ग्राहक|कर्मचारी|सैलरी|वेतन|टीम|सदस्य|व्यक्ति|ऑर्डर|प्रोडक्ट|टॉप|ट्रेंड|शेयर|सूची|कितनी|कितने|कितना|औसत|कुल|सारांश|दिखाओ|दिखाएँ|sabse|bikri|kamai|grahak|karmchari|vetan|kitni|kitne|kitna|dikhao|bataiye)/i

const LANGUAGE_REQUEST_RE =
  /\b(hinglish|speak in (?:hinglish|hindi|english)|talk in (?:hinglish|hindi|english)|(?:hinglish|hindi|english)\s+(?:me|mein)\s+(?:baat|bolo|bol|kare|karen|karo|bataye|likho)|hindi\s+(?:bolo|me|mein)|in hinglish)\b|(हिंदी में बात|हिंदी में बोलो|हिंग्लिश में)/i

const CAPABILITY_RE =
  /\b(who are you|what are you|what can you do|how can you help|how do you work|your name|aap kaun|tum kaun|kaun ho|kya kar sakte|kya karte ho)\b|(आप कौन|तुम कौन|क्या कर सकते|क्या करते हो|मदद)/i

const GREETING_RE =
  /\b(hi+|hello+|hey+|helo|hola|yo|sup|namaste|namaskar|good morning|good afternoon|good evening|good night)\b|(नमस्ते|नमस्कार|प्रणाम|हाय|हेलो)/i

const SMALL_TALK_RE =
  /\b(how are you|how r u|what'?s up|whats up|kaise ho|kaisa hai|kaisi ho|kya haal|sab badhiya|aur batao|aur kya|kya chal raha|theek ho|thik ho|kya baat|samajh aaya|samajh gaya)\b|(कैसे हो|कैसी हो|क्या हाल|और बताओ|क्या चल रहा)/i

const THANKS_OR_BYE_RE =
  /\b(thanks|thank you|thx|ty|shukriya|dhanyavaad|ok|okay|cool|nice|great|awesome|acha|accha|thik|theek|thik hai|theek hai|bye|goodbye|see you|alvida)\b|(धन्यवाद|शुक्रिया|ठीक है|अच्छा|बाय|अलविदा)/i

export function resolveReplyLanguage(
  prompt: string,
  fallbackLanguage: Language = 'en',
): ReplyLanguage {
  const trimmed = prompt.trim()
  if (DEVANAGARI_RE.test(trimmed)) {
    return 'hi'
  }
  if (HINGLISH_TOKEN_RE.test(trimmed)) {
    return 'hinglish'
  }
  return fallbackLanguage
}

export interface ClassifyIntentOptions {
  hasActiveWorkspace?: boolean
  workspaceTokens?: string[]
}

const PURE_GREETING_OR_THANKS_RE =
  /^(?:hi+|hello+|hey+|helo|hola|yo|sup|namaste|namaskar|good morning|good afternoon|good evening|thanks|thank you|thx|ty|shukriya|dhanyavaad|ok|okay|cool|nice|bye|goodbye|नमस्ते|नमस्कार|धन्यवाद|शुक्रिया|ठीक है)[!.\s]*$/i

export function classifyPromptIntent(
  prompt: string,
  options: ClassifyIntentOptions = {},
): ChatMessageMode {
  const trimmed = prompt.trim()
  if (!trimmed) return 'chat'

  if (LANGUAGE_REQUEST_RE.test(trimmed)) {
    return 'chat'
  }

  if (options.hasActiveWorkspace) {
    if (
      PURE_GREETING_OR_THANKS_RE.test(trimmed) ||
      CAPABILITY_RE.test(trimmed) ||
      SMALL_TALK_RE.test(trimmed)
    ) {
      return 'chat'
    }
    return 'sql'
  }

  if (options.workspaceTokens && options.workspaceTokens.length > 0) {
    const lower = trimmed.toLowerCase()
    if (options.workspaceTokens.some((tok) => tok && lower.includes(tok.toLowerCase()))) {
      return 'sql'
    }
  }

  const hasSqlDomain = SQL_DOMAIN_EN_RE.test(trimmed) || SQL_DOMAIN_HI_RE.test(trimmed)
  if (hasSqlDomain) {
    return 'sql'
  }

  if (
    CAPABILITY_RE.test(trimmed) ||
    GREETING_RE.test(trimmed) ||
    SMALL_TALK_RE.test(trimmed) ||
    THANKS_OR_BYE_RE.test(trimmed)
  ) {
    return 'chat'
  }

  if (/\b(show|find|fetch|get|analyze|plot|visualize|how\s+many|how\s+much|which|who|what)\b/i.test(trimmed)) {
    return 'sql'
  }

  return 'chat'
}

function buildLanguageRequestReply(prompt: string, replyLang: ReplyLanguage): string {
  const lower = prompt.toLowerCase()
  const wantsHindi =
    lower.includes('hindi') || prompt.includes('हिंदी')
  const wantsEnglish =
    lower.includes('english') && !lower.includes('hinglish')

  if (wantsHindi) {
    if (replyLang === 'hi') {
      return 'बिल्कुल! अब हम हिंदी में बात कर सकते हैं। अपनी CSV या Excel फ़ाइल अपलोड करें और बिक्री, स्टॉक, फीस या रेवेन्यू के बारे में कोई भी सवाल पूछें।'
    }
    return 'Bilkul! Hum Hindi aur Hinglish dono mein baat kar sakte hain. Apni CSV ya Excel file upload karein aur sales, stock, fees ya payments ke baare mein poochhein.'
  }

  if (wantsEnglish) {
    if (replyLang === 'hinglish') {
      return "Sure! Ab hum English mein baat kar sakte hain — upload a CSV or Excel file and ask about top products, monthly trends, stock, or dues."
    }
    return "Sure! Let's continue in English. Upload your CSV or Excel file and ask about sales trends, inventory, fees, or payments."
  }

  if (replyLang === 'hi') {
    return 'बिल्कुल! आप हिंग्लिश या हिंदी में आराम से बात कर सकते हैं — अपनी स्प्रेडशीट अपलोड करें और बताएं डेटा में क्या देखना है?'
  }
  return "Haan bilkul! Hum Hinglish mein baat kar sakte hain. Apni CSV/Excel file upload karein aur batao sales, stock, fees, ya payments mein kya dekhna hai?"
}

export function buildChatReply(prompt: string, fallbackLanguage: Language): string {
  const trimmed = prompt.trim()
  const replyLang = resolveReplyLanguage(trimmed, fallbackLanguage)

  if (LANGUAGE_REQUEST_RE.test(trimmed)) {
    return buildLanguageRequestReply(trimmed, replyLang)
  }

  if (CAPABILITY_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'मैं QURA AI हूँ — आपका रीड-ओनली बिज़नेस डेटा एनालिस्ट। आप अपनी CSV या Excel फ़ाइलें (फ़ार्मेसी, रिटेल, थोक, कॉलेज या वित्त डेटा) अपलोड कर सकते हैं, और मैं सुरक्षित SQL, चार्ट (Bar/Line/Pie) व सारांश तैयार करूँगा।'
    }
    if (replyLang === 'hinglish') {
      return "Main QURA AI hoon — aapka read-only business data analyst! Aap apni CSV ya Excel files (pharmacy, wholesale, retail, college fees, ya finance) upload karke sales, inventory, dues ya monthly trends pooch sakte ho."
    }
    return "I'm QURA AI, your read-only business data analyst. Upload any CSV or Excel file (pharmacy, retail, wholesale, college, or finance) and I'll generate safe SQL, interactive charts, and concise summaries."
  }

  if (THANKS_OR_BYE_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'धन्यवाद! जब भी आपको अपनी स्प्रेडशीट या बिज़नेस डेटा का विश्लेषण देखना हो, बस प्रश्न पूछें।'
    }
    if (replyLang === 'hinglish') {
      return 'Theek hai, shukriya! Jab bhi CSV ya Excel data mein sales, stock ya payments check karni ho, bas pooch lena.'
    }
    return "You're welcome! Whenever you're ready to explore your business spreadsheets, revenue, or inventory data, just ask."
  }

  if (SMALL_TALK_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'सब बढ़िया है! अपनी CSV या Excel फ़ाइल अपलोड करें और बताएं आज किस डेटा का विश्लेषण करना है — जैसे "टॉप 10 आइटम" या "मासिक ट्रेंड"?'
    }
    if (replyLang === 'hinglish') {
      return "Sab badhiya hai! CSV ya Excel file upload karein aur bataiye kya check karna hai — jaise 'Top 10 by revenue', 'Monthly trend', ya 'Category breakdown'."
    }
    return "Doing great and ready to help! Upload a CSV or Excel file and ask about any metric — for example, 'Top 10 by revenue' or 'Monthly trend'."
  }

  if (GREETING_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'नमस्ते! मैं QURA AI हूँ। अपनी CSV या Excel फ़ाइल अपलोड करें और बिक्री, इन्वेंटरी, फीस, भुगतान या ग्राहकों के बारे में पूछें।'
    }
    if (replyLang === 'hinglish') {
      return "Hello! Main QURA AI hoon. Apni CSV ya Excel file upload karein aur sales, stock, fees, payments, ya customers ke baare mein poochhein."
    }
    return "Hello! I'm QURA AI. Upload your CSV or Excel files to analyze sales, stock, fees, payments, or custom business metrics."
  }

  if (replyLang === 'hi') {
    return 'मैं आपके अपलोड किए गए बिज़नेस डेटा (CSV/Excel — बिक्री, स्टॉक, फीस, भुगतान और संचालन) के विश्लेषण में मदद कर सकता हूँ।'
  }
  if (replyLang === 'hinglish') {
    return "Samajh gaya! Main aapke uploaded CSV/Excel business data (sales, inventory, fees, payments, wholesale ya pharmacy) mein madad karta hoon — file upload karein aur sawaal poochhein."
  }
  return "I analyze uploaded CSV and Excel spreadsheets across retail, wholesale, pharmacy, education, and finance. Upload a file to get started, or ask for 'Top 10 by revenue' or 'Monthly trend'."
}
