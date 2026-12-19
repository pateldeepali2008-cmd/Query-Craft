import type { ChatMessageMode, Language } from '@/types/query'

export type ReplyLanguage = 'en' | 'hi' | 'hinglish'

const DEVANAGARI_RE = /[\u0900-\u097F]/

const HINGLISH_TOKEN_RE =
  /\b(hinglish|baat|kare|karen|karo|kya|kaise|kaisa|kaisi|batao|bataiye|aur|acha|accha|thik|theek|samajh|samjhe|samjha|bolo|bol|mein|haan|nahi|nhi|bhai|yaar|hoon|hai|hain|kar|sakte|shukriya|dhanyavaad|namaste|namaskar|aap|tum|kaun|haal|badhiya|chal|raha|rahi|madad|chahiye|dekhna|pooch|karna|sahi)\b|\b(hinglish|hindi|english)\s+me\b/i

const SQL_DOMAIN_EN_RE =
  /\b(car|cars|vehicle|vehicles|brand|brands|company|companies|price|prices|power|hp|horsepower|engine|engines|fuel|petrol|hybrid|suv|sedan|sports|sale|sales|sell|selling|sold|revenue|earnings|income|profit|order|orders|payment|payments|amount|emi|upi|paid|pending|cash|card|bank|customer|customers|client|clients|employee|employees|staff|salary|salaries|role|roles|experience|indore|bugatti|ferrari|porsche|mercedes|maybach|bmw|jaguar|defender|panamera|cayenne|macan|ciron|sf90|top|bottom|highest|lowest|most|least|expensive|cheapest|fastest|average|avg|sum|total|count|list|compare|comparison|trend|trends|month|monthly|quarter|quarterly|year|yearly|daily|date|share|percent|percentage|distribution|breakdown|sql|select|query|queries|table|tables|chart|charts|graph|graphs|bar|line|pie|database|schema|report|metrics|drop|delete|truncate|insert|update|alter|create|replace|grant|revoke|exec|execute|outfile|dumpfile)\b/i

const SQL_DOMAIN_HI_RE =
  /(कार|कारें|गाड़ी|गाड़ियाँ|बिक्री|रेवेन्यू|कमाई|पेमेंट|भुगतान|ग्राहक|कर्मचारी|सैलरी|वेतन|ऑर्डर|टॉप|ट्रेंड|शेयर|सूची|इंदौर|महंगी|सस्ती|कितनी|कितने|कितना|औसत|कुल|दिखाओ|दिखाएँ|sabse|mehngi|sasti|bikri|kamai|grahak|karmchari|vetan|kitni|kitne|kitna|dikhao|bataiye)/i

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

export function classifyPromptIntent(prompt: string): ChatMessageMode {
  const trimmed = prompt.trim()
  if (!trimmed) return 'chat'

  if (LANGUAGE_REQUEST_RE.test(trimmed)) {
    return 'chat'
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

  if (/\b(show|find|fetch|get|analyze|plot|visualize)\b/i.test(trimmed)) {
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
      return 'बिल्कुल! अब हम हिंदी में बात कर सकते हैं। शोरूम की कारों, बिक्री या रेवेन्यू के बारे में कोई भी सवाल पूछें।'
    }
    return 'Bilkul! Hum Hindi aur Hinglish dono mein baat kar sakte hain. Bataiye showroom ki cars, sales trend ya payments mein kya dekhna hai?'
  }

  if (wantsEnglish) {
    if (replyLang === 'hinglish') {
      return "Sure! Ab hum English mein baat kar sakte hain — just ask about top cars, monthly trends, or showroom payments."
    }
    return "Sure! Let's continue in English. Ask me about showroom cars, sales trends, payments, or customers."
  }

  if (replyLang === 'hi') {
    return 'बिल्कुल! आप हिंग्लिश या हिंदी में आराम से बात कर सकते हैं — बताइए शोरूम डेटा में क्या देखना है?'
  }
  return "Haan bilkul! Hum Hinglish mein baat kar sakte hain. Batao showroom ki cars, sales trend, ya payments mein kya dekhna hai?"
}

export function buildChatReply(prompt: string, fallbackLanguage: Language): string {
  const trimmed = prompt.trim()
  const replyLang = resolveReplyLanguage(trimmed, fallbackLanguage)

  if (LANGUAGE_REQUEST_RE.test(trimmed)) {
    return buildLanguageRequestReply(trimmed, replyLang)
  }

  if (CAPABILITY_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'मैं QURA AI हूँ — आपका रीड-ओनली शोरूम डेटा एनालिस्ट। आप मुझसे कारों की कीमत, मासिक बिक्री ट्रेंड, भुगतान स्टेटस, कर्मचारियों और ग्राहकों से जुड़े सवाल पूछ सकते हैं, और मैं सुरक्षित SQL, चार्ट (Bar/Line/Pie) व सारांश दिखाऊँगा।'
    }
    if (replyLang === 'hinglish') {
      return "Main QURA AI hoon — aapka read-only car showroom data analyst! Aap cars ke prices, monthly sales trend, payment status share, employees ya Indore customers ke baare mein pooch sakte ho. Try: 'Top 5 cars' ya 'Monthly trend'."
    }
    return "I'm QURA AI, your read-only car showroom data analyst. Ask me about car pricing, monthly sales trends, payment status shares, employees, or customers — I'll generate safe SQL, interactive charts, and concise summaries."
  }

  if (THANKS_OR_BYE_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'धन्यवाद! जब भी आपको शोरूम डेटा या बिक्री विश्लेषण देखना हो, बस अपना प्रश्न पूछें।'
    }
    if (replyLang === 'hinglish') {
      return 'Theek hai, shukriya! Jab bhi showroom sales, cars ya payments check karni ho, bas pooch lena.'
    }
    return "You're welcome! Whenever you're ready to explore showroom sales, cars, or revenue data, just ask."
  }

  if (SMALL_TALK_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'सब बढ़िया है! बताइए आज शोरूम के किस डेटा का विश्लेषण करना है — जैसे "टॉप 5 कारें" या "मासिक ट्रेंड"?'
    }
    if (replyLang === 'hinglish') {
      return "Sab badhiya hai! Aap bataiye, showroom data mein kya check karna hai? Jaise 'Top 5 cars', 'Monthly trend', ya 'Payment share'."
    }
    return "Doing great and ready to help! What showroom metric would you like to inspect — for example, 'Top 5 cars' or 'Monthly trend'?"
  }

  if (GREETING_RE.test(trimmed)) {
    if (replyLang === 'hi') {
      return 'नमस्ते! मैं QURA AI हूँ। बताइए आज शोरूम डेटा में क्या देखना है — कारें, बिक्री ट्रेंड, भुगतान या ग्राहक?'
    }
    if (replyLang === 'hinglish') {
      return "Hello! Main QURA AI hoon. Bataiye showroom data mein kya dekhna hai — cars, monthly sales trend, payment share, ya customers?"
    }
    return "Hello! I'm QURA AI. Ask me anything about showroom cars, sales trends, payments, or customers."
  }

  if (replyLang === 'hi') {
    return 'मैं शोरूम डेटा एनालिटिक्स (कारें, ऑर्डर, भुगतान, कर्मचारी और ग्राहक) में मदद कर सकता हूँ। उदाहरण के लिए पूछें: "टॉप 5 कारें" या "मासिक ट्रेंड"।'
  }
  if (replyLang === 'hinglish') {
    return "Samajh gaya! Main car showroom data analytics mein madad karta hoon — pooch sakte ho: 'Top 5 cars', 'Monthly trend', 'Payment share', ya 'Indore customers'."
  }
  return "I specialize in car showroom analytics across cars, orders, payments, employees, and customers. Try asking 'Top 5 cars', 'Monthly trend', or 'Payment share'."
}
