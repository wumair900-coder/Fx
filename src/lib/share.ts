export const CANONICAL_APP_URL = "https://mexc-futures-signals.vercel.app";

export function getShareUrl() {
  if (typeof window !== "undefined" && window.location.origin === CANONICAL_APP_URL) {
    return window.location.origin;
  }
  return CANONICAL_APP_URL;
}

export function appShareMessage(url = getShareUrl()) {
  return `Check out UMAIR_FX — Live MEXC Futures Trading Signals: ${url}`;
}

export async function copyText(text: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the textarea copy path used by older Android browsers.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

export function whatsappShareUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function telegramShareUrl(url: string, text: string) {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
}
