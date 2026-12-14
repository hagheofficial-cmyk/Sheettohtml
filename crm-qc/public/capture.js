/* capture.js — خروجی تصویر و PDF از یک بخش از صفحه (پرونده‌ی کارشناس)
 *
 * نکته‌ی مهم: نسخه‌ای که عکس گرفته می‌شود با «همان عرض» عنصر اصلی ساخته
 * می‌شود. اگر عرض عوض شود، جدول‌ها دوباره می‌چینند و ستون‌ها جابه‌جا به نظر
 * می‌رسند (باگ گزارش‌شده). ارتفاع عکس‌جای‌گرفته هم دقیقاً به اندازه‌ی خود
 * canvas اصلی است، نه یک عدد ثابت.
 */
(function () {
'use strict';

const CSS_VARS = ['bg', 'bg-2', 'panel', 'panel-2', 'panel-soft', 'soft', 'line', 'line-soft', 'border',
  'ink', 'ink-2', 'muted', 'brand', 'brand-soft', 'violet', 'violet-soft', 'good', 'good-soft', 'bad',
  'bad-soft', 'warn', 'warn-soft'];

function themeBackground() {
  return getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#0b1220';
}

/* جای canvasها تصویر ثابت می‌گذاریم؛ ابعاد از خود canvas گرفته می‌شود تا
 * نسبت تصویر با چیزی که کاربر می‌بیند یکی بماند. */
function freezeCanvases(source, copy) {
  const originals = [...source.querySelectorAll('canvas')];
  const copies = [...copy.querySelectorAll('canvas')];
  originals.forEach((canvas, index) => {
    const target = copies[index];
    if (!target) return;
    let url = '';
    try { url = canvas.toDataURL('image/png'); } catch (e) { url = ''; }
    if (!url) return;
    const rect = canvas.getBoundingClientRect();
    const image = document.createElement('img');
    image.src = url;
    // Reserve the chart's aspect ratio before its data URL has loaded.
    if (rect.width && rect.height) { image.width = Math.round(rect.width); image.height = Math.round(rect.height); }
    image.style.cssText = 'display:block;max-width:100%;height:auto;' +
      (rect.width ? `width:${Math.round(rect.width)}px;` : 'width:100%;');
    target.replaceWith(image);
  });
}

/* عنصر کلون‌شده با عرض ثابت، تا چیدمان جدول‌ها دقیقاً مثل صفحه بماند. */
function buildHost(source, prepare) {
  const host = document.createElement('div');
  host.className = 'capture-host';
  host.dataset.theme = document.documentElement.dataset.theme || 'dark';
  const css = getComputedStyle(document.documentElement);
  CSS_VARS.forEach((key) => host.style.setProperty('--' + key, css.getPropertyValue('--' + key)));
  const copy = source.cloneNode(true);
  host.appendChild(copy);
  freezeCanvases(source, copy);
  if (prepare) prepare(copy);
  const rect = source.getBoundingClientRect();
  /* عرض عکس = عرض واقعی کارت‌ها (حداقل ۱۲۰۰ برای خوانایی جدول‌ها)؛ ثابت‌بودن
   * همین عرض است که از جابه‌جایی ستون‌ها در خروجی جلوگیری می‌کند. */
  const width = Math.min(1600, Math.max(1200, Math.round(rect.width || source.scrollWidth || 1200)));
  host.style.width = width + 'px';
  host.style.boxSizing = 'border-box';
  host.style.padding = '0';
  // Bulk profiles are rendered in a fixed, off-screen staging container.
  // The clone must be in normal flow inside the capture host; retaining the
  // staging position makes the host height zero, so PDF export fails.
  copy.style.position = 'relative';
  copy.style.left = 'auto'; copy.style.right = 'auto';
  copy.style.top = 'auto'; copy.style.bottom = 'auto';
  copy.style.zIndex = 'auto'; copy.style.transform = 'none';
  copy.style.width = '100%';
  document.body.appendChild(host);
  return { host, copy, width };
}

async function toCanvas(source, prepare) {
  if (!source || !source.isConnected) throw new Error('پرونده‌ی آماده‌ای برای خروجی وجود ندارد');
  if (typeof window.html2canvas !== 'function') throw new Error('کتابخانه‌ی عکس بارگذاری نشده است');
  const { host } = buildHost(source, prepare);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const width = Math.ceil(Math.max(host.clientWidth, host.scrollWidth, parseFloat(host.style.width) || 0));
    host.style.width = width + 'px';
    const height = Math.max(host.scrollHeight, 200);
    const scale = Math.min(1.6, 30000 / height, 4000 / width, Math.sqrt(24000000 / (width * height)));
    if (scale < 0.45) UI.toast.info('این بازه سوابق زیادی دارد؛ تصویر کامل طولانی است. برای بررسی ریز مقادیر، خروجی اکسل هم قابل دانلود است.', 6000);
    return await html2canvas(host, {
      backgroundColor: themeBackground(), scale, useCORS: true, logging: false,
      width, height, windowWidth: window.innerWidth, windowHeight: window.innerHeight
    });
  } finally { host.remove(); }
}

function fileName(name, extension) {
  return String(name || 'کارنامه').replace(/[\\/:*?"<>|]/g, '-') + '.' + extension;
}

async function download(source, filename, prepare) {
  const canvas = await toCanvas(source, prepare);
  const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error('ساخت فایل عکس ممکن نشد')), 'image/png'));
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName(filename, 'png');
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { width: canvas.width, height: canvas.height };
}

/* One continuous PDF page per profile. Tall profiles use a tall page (up to
 * PDF's 14400pt limit), so the details stay zoomable instead of being squeezed
 * onto A4. Bounded captures are placed edge-to-edge on that same page. */
async function downloadPdf(source, filename, prepare, options) {
  if (!source || !source.isConnected) throw new Error('پرونده‌ی آماده‌ای برای خروجی وجود ندارد');
  if (typeof window.html2canvas !== 'function') throw new Error('کتابخانه‌ی عکس بارگذاری نشده است');
  const lib = window.jspdf && (window.jspdf.jsPDF || window.jspdf);
  if (!lib) throw new Error('کتابخانه‌ی PDF بارگذاری نشده است');
  const { host } = buildHost(source, prepare);
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const width = Math.ceil(Math.max(host.clientWidth, host.scrollWidth, parseFloat(host.style.width) || 0));
    host.style.width = width + 'px';
    const height = Math.ceil(Math.max(host.scrollHeight, host.getBoundingClientRect().height));
    if (!width || !height) throw new Error('ابعاد محتوای PDF قابل محاسبه نیست');
    const margin = 18, maxPage = 14400;
    const ratio = Math.min((842 - 2 * margin) / width, (maxPage - 2 * margin) / height);
    const imageWidth = width * ratio, imageHeight = height * ratio;
    const pageWidth = imageWidth + margin * 2, pageHeight = Math.max(595, imageHeight + margin * 2);
    const pdf = new lib({ unit: 'pt', format: [pageWidth, pageHeight],
      orientation: pageWidth > pageHeight ? 'landscape' : 'portrait', compress: true });
    const batchLimit = 6000;
    for (let y = 0; y < height; y += batchLimit) {
      const batchHeight = Math.min(batchLimit, height - y);
      const scale = Math.min(1.2, 3000 / width, 6000 / batchHeight, Math.sqrt(12000000 / (width * batchHeight)));
      const canvas = await window.html2canvas(host, {
        backgroundColor: themeBackground(), scale, useCORS: true, logging: false,
        width, height: batchHeight, x: 0, y,
        windowWidth: window.innerWidth, windowHeight: window.innerHeight, scrollX: 0, scrollY: 0,
        onclone: (doc, clonedHost) => {
          if (clonedHost && clonedHost.parentNode === doc.body) {
            [...doc.body.children].forEach(node => { if (node !== clonedHost && node.tagName !== 'STYLE') node.remove(); });
          }
        }
      });
      if (!canvas.width || !canvas.height) throw new Error('تصویر کارنامه برای PDF ساخته نشد');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', margin, margin + y * ratio, imageWidth, batchHeight * ratio);
      canvas.width = canvas.height = 0;
    }
    const blob = options && options.blob ? pdf.output('blob') : null;
    if (!blob) pdf.save(fileName(filename, 'pdf'));
    return { pages: 1, width, height, blob };
  } finally { host.remove(); }
}

async function imageBlob(source, prepare) {
  const canvas = await toCanvas(source, prepare);
  try { return await new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('ساخت تصویر ممکن نشد')), 'image/png')); }
  finally { canvas.width = canvas.height = 0; }
}
window.QCCapture = { download, downloadPdf, toCanvas, imageBlob };
})();
