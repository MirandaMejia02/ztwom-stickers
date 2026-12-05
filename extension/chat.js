// This function runs in the selected tab. Keep it independent of the extension page.
export function leerChat() {
  if (!['www.tiktok.com', 'tiktok.com'].includes(location.hostname) ||
      !/^\/messages(?:\/|$)/.test(location.pathname)) {
    return { error: 'Abrí TikTok Web en Mensajes y volvé a pulsar la extensión.' };
  }

  const panel = document.getElementById('main-content-messages');
  const perfil = panel?.querySelector('a[aria-label][href*="/@"], [aria-label] a[href*="/@"]');
  if (!panel || !perfil) return { error: 'Elegí una conversación en TikTok Web y volvé a buscar.' };

  const nombre = perfil.getAttribute('aria-label') ||
    perfil.closest('[aria-label]')?.getAttribute('aria-label') || '';
  const cuenta = new URL(perfil.href, location.href).pathname;
  const chat = nombre.replace(/^(?:perfil de|visit|go to)\s+/i, '') || cuenta.slice(1);
  const stickers = [];
  for (const imagen of panel.querySelectorAll('img[alt="sticker" i], img[class*="StickerImage"]')) {
    if (!imagen.getClientRects().length) continue;
    const origen = imagen.currentSrc || imagen.getAttribute('src');
    if (origen) stickers.push(origen);
  }
  return { chat, cuenta, stickers };
}

export function identificarSticker(origen) {
  let url;
  try {
    url = new URL(origen);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/(^|\.)(ibyteimg\.com|tiktokcdn\.com|tiktokcdn-us\.com)$/.test(url.hostname)) return null;

  const archivo = url.pathname.split('/').pop();
  const extension = archivo?.match(/\.(a?webp|png|gif|jpe?g|mp4)$/i)?.[1].toLowerCase();
  if (!extension) return null;
  return { clave: url.pathname, url: url.href, extension: extension === 'awebp' ? 'webp' : extension };
}
