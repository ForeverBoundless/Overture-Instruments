/*
 * Library page entry point. Launch buttons use Google's Material Web
 * component; each instrument builds its own panel on its own page.
 */
import './library.js?v=20261119-tile-consistency-r1';

// Enhancement only: the catalog remains functional if the CDN is offline.
// The custom element's text still presents a usable Launch control while
// Material Web upgrades it whenever the library is available.
import('https://esm.sh/@material/web@2.4.1/button/filled-button.js').catch(() => {});
