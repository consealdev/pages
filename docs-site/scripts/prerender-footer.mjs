// A copy from the portal (ui/pages/prerender-footer.mjs), which `node build.mjs --pages --site <slug>` writes into
// the site's docs-site/scripts. Edit it there, never here.
//
// Writes the footer that product-pages.js draws into the pages' own HTML, so a reader that doesn't run script (Bing,
// a link preview, an AI crawler, a browser with script off) gets its links too. lpdf.io does the same for its own
// elements (prerender-pages.mjs in lpdf-pages).
//
// Each page with an empty <product-footer> is loaded in jsdom with the scripts it loads, as a browser would load it,
// and what the element drew is written into the page with `data-prerendered`, which tells the element to replace it
// with its own when it connects (LightElement, in the portal's ui). It runs on the assembled site (assemble-site.sh)
// and nothing is committed, so the copy comes from the bundle that draws it and cannot drift from it.
//
// The links carry the deploy placeholders the bundle does (__PORTAL_URL__, __CODESENSE_URL__). The deploy replaces
// them in the pages as it does in the bundle.
//
// A page with no footer to draw is left as it is, and so is one that was drawn already: its element is not empty.
//
// Usage: node prerender-footer.mjs <site-dir> <site-url>
//   <site-url> is the address the site's root is served at, with its slash, such as https://conseal.dev/. Every
//   site is served at the root of its domain, where the footer's logo links.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { JSDOM, VirtualConsole, requestInterceptor } from 'jsdom';

const ELEMENTS = /<(product-footer)\b([^>]*)>\s*<\/\1>/g;
// Not pages of the site's own: the docs are Starlight's HTML, and the assets are what the pages load.
const SKIP_FOLDERS = new Set(['docs', 'assets']);
const SETTLE_TIMEOUT_MS = 20000;

const [siteArg, siteUrlArg] = process.argv.slice(2);
if (!siteArg || !siteUrlArg?.endsWith('/'))
{
    console.error('usage: prerender-footer.mjs <site-dir> <site-url>, the URL ending in /');
    process.exit(2);
}
const site = path.resolve(siteArg);
const siteUrl = new URL(siteUrlArg);

const MIME_TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };

/**
 * Answers every request jsdom makes under the site's URL from the site's own files, and anything from anywhere else
 * with nothing: no analytics, no fonts, no network.
 */
const siteFiles = requestInterceptor(async request =>
{
    const url = new URL(request.url);
    const type = MIME_TYPES[path.extname(url.pathname)] ?? 'application/octet-stream';
    let body = '';
    if (url.origin === siteUrl.origin && url.pathname.startsWith(siteUrl.pathname))
    {
        const rel = decodeURIComponent(url.pathname.slice(siteUrl.pathname.length));
        try { body = await fs.readFile(path.join(site, rel)); }
        catch { return new Response('', { status: 404, headers: { 'Content-Type': type } }); }
    }
    return new Response(body, { headers: { 'Content-Type': type } });
});

async function pageFiles(dir, rel = '')
{
    const files = [];
    for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true }))
    {
        const child = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory())
        {
            if (rel || !SKIP_FOLDERS.has(entry.name)) files.push(...await pageFiles(dir, child));
        }
        else if (entry.name.endsWith('.html')) files.push(child);
    }
    return files;
}

/** What jsdom lacks and the pages ask for: media queries. */
function addBrowserApis(window)
{
    window.matchMedia = media => ({
        matches: false, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    });
}

function waitFor(condition, what)
{
    return new Promise((resolve, reject) =>
    {
        const started = Date.now();
        const poll = () =>
        {
            if (condition()) resolve();
            else if (Date.now() - started > SETTLE_TIMEOUT_MS) reject(new Error(`${what} drew nothing in ${SETTLE_TIMEOUT_MS / 1000}s`));
            else setTimeout(poll, 50);
        };
        poll();
    });
}

/**
 * Loads the page as a browser would and returns what each of its footers drew, in document order.
 *
 * @param rel the page's path in the site, such as `license/index.html`.
 * @param source the page's HTML.
 * @param count how many elements to wait for.
 */
async function drawElements(rel, source, count)
{
    const errors = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', error => errors.push(String(error.message).split('\n')[0]));

    const url = new URL(rel.replace(/(^|\/)index\.html$/, '$1'), siteUrl).href;
    const dom = new JSDOM(source, {
        url, runScripts: 'dangerously', resources: { interceptors: [siteFiles] }, pretendToBeVisual: true, virtualConsole,
        beforeParse: addBrowserApis,
    });
    try
    {
        await new Promise(resolve => dom.window.addEventListener('load', resolve));
        const elements = [...dom.window.document.querySelectorAll('product-footer')];
        if (elements.length !== count) throw new Error(`${rel} has ${elements.length} footers to draw and ${count} the script can place`);
        for (const element of elements) await waitFor(() => element.childElementCount > 0, `<product-footer> of ${rel}`);

        return elements.map(element =>
        {
            if (!element.querySelector('a[href]')) throw new Error(`<product-footer> of ${rel} drew no links`);
            return { html: element.innerHTML.replace(/<!--[\s\S]*?-->/g, ''), links: element.querySelectorAll('a[href]').length };
        });
    }
    catch (error)
    {
        if (errors.length) error.message += `\n  the page's script reported:\n    ${errors.join('\n    ')}`;
        throw error;
    }
    finally
    {
        dom.window.close();
    }
}

let drawn = 0;
for (const rel of await pageFiles(site))
{
    const file = path.join(site, rel);
    const source = await fs.readFile(file, 'utf8');
    const matches = [...source.matchAll(ELEMENTS)];
    if (!matches.length) continue;

    const elements = await drawElements(rel, source, matches.length);
    let index = 0;
    const page = source.replace(ELEMENTS, (_, tag, attributes) => `<${tag}${attributes} data-prerendered>${elements[index++].html}</${tag}>`);
    await fs.writeFile(file, page);

    drawn++;
    console.log(`prerendered ${rel}: ${elements.map(element => `product-footer (${element.links} links)`).join(', ')}`);
}
if (!drawn)
{
    console.error(`no page in ${site} has a <product-footer> to draw`);
    process.exit(1);
}
console.log(`Prerendered ${drawn} pages in ${site}`);
