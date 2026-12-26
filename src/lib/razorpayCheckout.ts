export interface RazorpayPaymentSuccessPayload {
  razorpay_payment_id: string
  razorpay_order_id?: string
  razorpay_signature?: string
}

interface RazorpayCheckoutOptions {
  key: string
  amount: number
  currency: string
  name: string
  description?: string
  order_id: string
  prefill?: {
    name?: string
    email?: string
  }
  theme?: {
    color?: string
  }
  handler?: (response: RazorpayPaymentSuccessPayload) => void
  modal?: {
    ondismiss?: () => void
  }
}

interface RazorpayInstance {
  open: () => void
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance
  }
}

const RAZORPAY_SCRIPT_SRC = 'https://checkout.razorpay.com/v1/checkout.js'
let scriptLoadPromise: Promise<void> | null = null

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout requires a browser environment.'))
  }
  if (window.Razorpay) {
    return Promise.resolve()
  }
  if (scriptLoadPromise) {
    return scriptLoadPromise
  }

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SCRIPT_SRC}"]`,
    )
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener(
        'error',
        () => {
          scriptLoadPromise = null
          reject(new Error('Could not load Razorpay Checkout SDK.'))
        },
        { once: true },
      )
      return
    }

    const script = document.createElement('script')
    script.src = RAZORPAY_SCRIPT_SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      scriptLoadPromise = null
      reject(new Error('Could not load Razorpay Checkout SDK.'))
    }
    document.head.appendChild(script)
  })

  return scriptLoadPromise
}

export async function openRazorpayCheckout(
  options: RazorpayCheckoutOptions,
): Promise<void> {
  await loadRazorpayCheckoutScript()
  if (!window.Razorpay) {
    throw new Error('Razorpay Checkout failed to initialize.')
  }
  const instance = new window.Razorpay(options)
  instance.open()
  const container = document.querySelector<HTMLElement>('.razorpay-container')
  if (container) {
    container.style.zIndex = '2147483647'
  }
}
