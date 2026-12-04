#!/usr/bin/env bash
#
# Points an assembled site at one stage: pre (pre.conseal.dev) or prod (conseal.dev).
#
# The pages' canonical addresses and the sitemaps name conseal.dev on both stages, so the same files go to pre and then
# to prod: what was looked at on pre is what ships. One thing in them follows the stage: the footer's links to the
# customer portal and to Terms, Privacy and Refunds on codesense.dev, which are my-pre.codesense.dev and
# pre.codesense.dev from pre, my.codesense.dev and codesense.dev from prod. The footer's bundle (product-pages.js) and
# the footer that assemble-site.sh wrote into the pages carry placeholders for them, which this fills. What a stage
# adds is beside the pages:
#
#   pre    a CNAME of pre.conseal.dev, which GitHub Pages reads from the gh-pages branch of consealdev/pages-pre, and
#          a robots.txt that disallows everything, so pre stays out of search results.
#   prod   www/robots.txt as it is, which allows everything and names the sitemap. No CNAME: the custom domain of
#          conseal.dev is set in the Pages settings of consealdev/pages, which a workflow deploy reads in place of
#          a file.
#
# Then it checks what it wrote, so a stage never ships with another stage's host or robots.txt.
#
# Usage: set-stage.sh <site-dir> pre|prod
set -euo pipefail

site=${1:?usage: set-stage.sh <site-dir> pre|prod}
stage=${2:?usage: set-stage.sh <site-dir> pre|prod}

if [ ! -f "$site/index.html" ]; then
    echo "::error::$site/index.html is missing: assemble the site first (.github/assemble-site.sh)"
    exit 1
fi

case "$stage" in
    pre)
        echo "pre.conseal.dev" > "$site/CNAME"
        printf 'User-agent: *\nDisallow: /\n' > "$site/robots.txt"
        portal=https://my-pre.codesense.dev
        codesense=https://pre.codesense.dev
        ;;
    prod)
        # The site as assembled is prod's, bar the footer's links
        portal=https://my.codesense.dev
        codesense=https://codesense.dev
        ;;
    *)
        echo "::error::unknown stage '$stage': expected pre or prod"
        exit 1
        ;;
esac

# The pages and their scripts, not the docs, which carry no placeholder
{ grep -rlE '__PORTAL_URL__|__CODESENSE_URL__' "$site" --include='*.html' --include='*.js' --exclude-dir=docs || true; } \
    | xargs -r sed -i "s|__PORTAL_URL__|$portal|g; s|__CODESENSE_URL__|$codesense|g"

if [ ! -f "$site/assets/js/product-pages.js" ]; then
    echo "::error::$site/assets/js/product-pages.js is missing: the footer has nothing to draw it"
    exit 1
fi
if grep -rqE '__[A-Z]+_URL__' "$site" --include='*.html' --include='*.js' --exclude-dir=docs; then
    echo "::error::a placeholder is still in a page or a script after setting the $stage URLs"
    exit 1
fi
# A bundle built for local development has the local hosts in it in place of the placeholders
if grep -rqE 'my-local\.codesense\.dev|codesense\.local' "$site" --include='*.html' --include='*.js'; then
    echo "::error::the site refers to a local host: build the bundle with 'node build.mjs --pages --site conseal' in the portal's ui"
    exit 1
fi
if ! grep -q "href=\"$portal\"" "$site/index.html"; then
    echo "::error file=$site/index.html::the home page's footer does not link the $stage portal, $portal: assemble-site.sh writes the footer into it"
    exit 1
fi

if [ ! -f "$site/robots.txt" ]; then
    echo "::error::$site/robots.txt is missing"
    exit 1
fi

if [ "$stage" = pre ]; then
    if [ "$(tr -d '[:space:]' < "$site/CNAME")" != "pre.conseal.dev" ]; then
        echo "::error file=$site/CNAME::CNAME is not pre.conseal.dev"
        exit 1
    fi
    if ! grep -qx 'Disallow: /' "$site/robots.txt"; then
        echo "::error file=$site/robots.txt::pre's robots.txt does not disallow everything"
        exit 1
    fi
else
    if [ -e "$site/CNAME" ]; then
        echo "::error file=$site/CNAME::prod has a CNAME: conseal.dev is set in the repository's Pages settings, and a file here would only be a second place to say it"
        exit 1
    fi
    if grep -qx 'Disallow: /' "$site/robots.txt"; then
        echo "::error file=$site/robots.txt::prod's robots.txt disallows everything"
        exit 1
    fi
    # Text files only (-I skips binaries): no page, sitemap or script of prod may name a pre host. pre\.codesense\.dev
    # finds my-pre.codesense.dev too.
    refs=$(grep -rIlE 'pre\.conseal\.dev|pre\.codesense\.dev' "$site" || true)
    if [ -n "$refs" ]; then
        echo "::error::prod refers to a pre host in:"
        echo "$refs"
        exit 1
    fi
fi

echo "Set $site to $stage: portal $portal, codesense.dev $codesense"
