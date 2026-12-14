#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const CRM = path.resolve(__dirname, '..');
const PUBLIC = path.join(CRM, 'public');
const SHARED = path.join(CRM, 'shared');
const MODULES = path.join(CRM, 'node_modules');

/* The default build embeds vendor code/fonts locally for anonymous deployments.
 * --offline writes the same build to a separate ignored folder; --cdn is an
 * explicitly less-isolated legacy option for projects that accept CDN risk. */
const MODE = process.argv.includes('--cdn') ? 'cdn' : 'offline';
const OUT = process.argv.includes('--offline') ? path.join(CRM, 'apps-script-full', 'offline') : path.join(CRM, 'apps-script-full');
const SERVER_SOURCE = path.join(CRM, 'apps-script-full', 'Server.gs');

/* public/vendor/* → npm package + published file. Versions come from the
 * installed packages, and each mapped file must exist locally so a wrong path
 * fails the build instead of shipping a dead CDN link. */
const VENDOR_CDN = {
  'vendor/chart.umd.min.js': ['chart.js', 'dist/chart.umd.min.js'],
  'vendor/xlsx.full.min.js': ['xlsx', 'dist/xlsx.full.min.js'],
  'vendor/exceljs.min.js': ['exceljs', 'dist/exceljs.min.js'],
  'vendor/html2canvas.min.js': ['html2canvas', 'dist/html2canvas.min.js'],
  'vendor/jspdf.umd.min.js': ['jspdf', 'dist/jspdf.umd.min.js'],
  'vendor/jszip.min.js': ['jszip', 'dist/jszip.min.js']
};
const FONT_AWESOME_PKG = '@fortawesome/fontawesome-free';
const VAZIR_PKG = '@fontsource/vazirmatn';

function read(file) { return fs.readFileSync(file, 'utf8'); }
function installedVersion(pkg) {
  const manifest = path.join(MODULES, ...pkg.split('/'), 'package.json');
  if (!fs.existsSync(manifest)) throw new Error(`Missing dependency ${pkg}. Run: npm --prefix crm-qc ci`);
  return JSON.parse(read(manifest)).version;
}
function jsDelivr(pkg, file) {
  if (!fs.existsSync(path.join(MODULES, ...pkg.split('/'), file))) {
    throw new Error(`CDN mapping is stale: ${pkg}@…/${file} is not in node_modules`);
  }
  return `https://cdn.jsdelivr.net/npm/${pkg}@${installedVersion(pkg)}/${file}`;
}
function dataUri(file) {
  const ext = path.extname(file).toLowerCase();
  const mime = ({
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
    '.gif': 'image/gif', '.webp': 'image/webp'
  })[ext] || 'application/octet-stream';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}
function safeInlineScript(source) {
  // A literal `</script` inside inlined vendor code would close the element early.
  return source.replace(/<\/script/gi, '<\\/script');
}
function safeInlineStyle(source) {
  return source.replace(/<\/style/gi, '<\\/style');
}
function inlineCss(source, baseDir) {
  return source.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (whole, quote, rawUrl) => {
    const url = String(rawUrl || '').trim();
    if (!url || /^(?:data:|https?:|\/\/|#)/i.test(url)) return whole;
    const cleanUrl = url.split('?')[0];
    const file = path.resolve(baseDir, cleanUrl);
    if (!file.startsWith(CRM + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return whole;
    return `url("${dataUri(file)}")`;
  });
}
function styleTag(css, label) {
  return `\n<style>/* ${label} */\n${safeInlineStyle(css)}\n</style>\n`;
}
function scriptTag(source, label) {
  return `\n<script>/* ${label} */\n${safeInlineScript(source)}\n</script>\n`;
}
function fontAwesomeCss() {
  const file = path.join(MODULES, ...FONT_AWESOME_PKG.split('/'), 'css', 'all.min.css');
  if (!fs.existsSync(file)) throw new Error('Font Awesome dependency is missing. Run npm ci first.');
  return inlineCss(read(file), path.dirname(file));
}
function fontAwesomeTag() {
  if (MODE === 'cdn') return `\n<link rel="stylesheet" href="${jsDelivr(FONT_AWESOME_PKG, 'css/all.min.css')}">\n`;
  return styleTag(fontAwesomeCss(), 'bundled Font Awesome');
}
function vazirCss() {
  const file = path.join(PUBLIC, 'fonts.css');
  if (MODE === 'cdn') {
    // fonts.css points at ./vendor/vazirmatn/*.woff2 — serve those from jsDelivr.
    return read(file).replace(/url\(\.\/vendor\/vazirmatn\/([^)]+)\)/g, (whole, name) => {
      const cleaned = name.replace(/["']/g, '').trim();
      return `url(${jsDelivr(VAZIR_PKG, 'files/' + cleaned)})`;
    });
  }
  return inlineCss(read(file), PUBLIC);
}
/* Vendor libraries: either an external CDN tag (small file) or inlined (offline). */
function vendorScriptTag(cleanPath) {
  const mapping = VENDOR_CDN[cleanPath];
  if (MODE === 'cdn') {
    if (!mapping) throw new Error(`No CDN mapping for ${cleanPath}`);
    return `\n<script src="${jsDelivr(mapping[0], mapping[1])}"></script>\n`;
  }
  const file = mapping ? path.join(MODULES, ...mapping[0].split('/'), mapping[1]) : path.join(PUBLIC, cleanPath);
  if (!fs.existsSync(file)) throw new Error(`Cannot bundle vendor script ${cleanPath}`);
  let source = read(file);
  if (cleanPath === 'vendor/jspdf.umd.min.js') {
    source = source.replace(/\/\*\*\s*\* @license\s*Copyright \(c\) 2008, Adobe Systems Incorporated[\s\S]*?\*\//g, block => block.replace(/[ \t]+$/gm, ''));
  }
  return scriptTag(source, cleanPath);
}


function bundleReport() {
 let html = read(path.join(PUBLIC, 'call-admin-report.html'));
 html = html.replace(/<link\b[^>]*href=["'][^"']*(?:favicon|apple-touch-icon)[^"']*["'][^>]*>/gi, '');
 html = html.replace(/<link\b[^>]*href=["']vendor\/fontawesome\/css\/all\.min\.css["'][^>]*>/gi, fontAwesomeTag());
 html = html.replace(/<link\b[^>]*href=["']callReportTheme\.css["'][^>]*>/gi, styleTag(inlineCss(read(path.join(PUBLIC,'callReportTheme.css')),PUBLIC),'report theme'));
 html = html.replace(/@import\s+url\(["']?\.\/fonts\.css["']?\)\s*;/gi, vazirCss());
 html = html.replace(/src=(["'])logo\.png(?:\?[^"']*)?\1/g, `src="${dataUri(path.join(PUBLIC,'icon-192.png'))}"`);
 return scripts(html);
}
function scripts(html) {
 return html.replace(/<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi, (tag,src) => {
  const clean=src.split(/[?#]/)[0].replace(/^\/+/, '');
  if(clean==='pages/sheets.js')return '';
  if(clean.startsWith('vendor/'))return vendorScriptTag(clean);
  const file=path.resolve(PUBLIC,clean);
  if(!file.startsWith(PUBLIC+path.sep)||!fs.existsSync(file))throw Error('Missing '+src);
  return scriptTag(read(file),clean);
 });
}
let html=read(path.join(PUBLIC,'index.html'));
html=html.replace(/\s*<a href="#\/sheets"[\s\S]*?<\/a>/i,'');
html=html.replace(/<link[^>]+(?:rel=["'](?:icon|manifest|apple-touch-icon|shortcut icon)["']|href=["'][^"']*(?:favicon|manifest|apple-touch-icon)[^"']*["'])[^>]*>/gi,'');
html=html.replace(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi,(tag,href)=>{
 if(/vendor\/fontawesome\/css\/all\.min\.css/i.test(href))return fontAwesomeTag();
 const name=href.split(/[?#]/)[0];
 if(name==='styles.css'||name==='enhancements.css')return styleTag(inlineCss(read(path.join(PUBLIC,name)),PUBLIC).replace(/@import\s+url\(["']?\.\/fonts\.css["']?\)\s*;/gi,''),name);
 return tag;
});
html=html.replace('<main class="content" id="content">', '<div style="padding:10px 18px;background:#694d12;color:#fff;font-size:13px">نسخه محلی و مستقل: داده‌ها فقط در این مرورگر ذخیره می‌شوند. برای جلوگیری از تداخل، هم‌زمان فقط یک تب باز باشد و مرتب از مرکز داده پشتیبان بگیرید. اتصال و همگام‌سازی با Google Sheets وجود ندارد.</div><main class="content" id="content">');
html=html.replace('</head>',styleTag(vazirCss(),'fonts')+scriptTag('window.APP_LOCAL_FILE=true; window.APP_SCRIPT_LOGO_DATA='+JSON.stringify(dataUri(path.join(PUBLIC,'icon-192.png')))+';','local mode')+'</head>');
html=html.replace(/src=(["'])logo\.png(?:\?[^"']*)?\1/g,`src="${dataUri(path.join(PUBLIC,'icon-192.png'))}"`);
html=html.replace(/<script>\s*App\.init\(\);\s*<\/script>/i,scriptTag('window.LOCAL_CALL_REPORT=new TextDecoder().decode(Uint8Array.from(atob('+JSON.stringify(Buffer.from(bundleReport()).toString('base64'))+'),c=>c.charCodeAt(0)));','embedded report')+scriptTag(read(path.join(PUBLIC,'local-file.js')),'local persistence'));
html=scripts(html);
const output=path.resolve(process.argv[2]||path.join(CRM,'..','outputs','CRM-QC-Offline.html'));
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,html);console.log('Built '+output+' ('+html.length+' characters)');
