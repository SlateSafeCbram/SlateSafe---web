// Product Gallery Component - local first-party media from products.json

// Small files committed next to the source:
//   images/products/SKU/01.jpg -> images/products/SKU/thumbs/01.jpg and .../w800/01.jpg
//   images/flat-cable-macro.png -> images/thumbs/flat-cable-macro.jpg
function slatesafeRenditionUrl(url, folder) {
    if (!url || /^https?:\/\//i.test(url)) return '';
    const clean = String(url).split(/[?#]/)[0];
    const leading = clean.charAt(0) === '/' ? '/' : '';
    const parts = clean.replace(/^\/+/, '').split('/');
    const file = parts.pop();
    if (!file) return '';
    const base = file.replace(/\.(png|jpe?g|webp)$/i, '.jpg');
    parts.push(folder, base);
    return leading + parts.join('/');
}

// Intrinsic widths. The w800 folder caps the long side at 800, so a tall
// frame such as 03-white-full-length.jpg is 600px wide, not 800.
const SLATESAFE_IMAGE_WIDTHS = {
    'images/flat-cable-macro.png': 1024,
    'images/w800/flat-cable-macro.jpg': 800,
    'images/samsung-tab-a9.png': 1195,
    'images/w800/samsung-tab-a9.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/01-black-studio-both-ends.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/01-black-studio-both-ends.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/02-white-studio-both-ends.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/02-white-studio-both-ends.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/03-white-full-length.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/03-white-full-length.jpg': 600,
    'images/products/CAB-RA20CM-MF-BLK-V1/04-black-female-side.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/04-black-female-side.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/05-black-male-profile.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/05-black-male-profile.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/06-black-male-angle.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/06-black-male-angle.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/07-white-male-macro.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/07-white-male-macro.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/08-black-female-port.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/08-black-female-port.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/09-black-female-port-detail.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/09-black-female-port-detail.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/10-black-male-head-on.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/10-black-male-head-on.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/11-installed-tablet-profile.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/11-installed-tablet-profile.jpg': 800,
    'images/products/CAB-RA20CM-MF-BLK-V1/12-installed-enclosure-edge.jpg': 1600,
    'images/products/CAB-RA20CM-MF-BLK-V1/w800/12-installed-enclosure-edge.jpg': 800,
    'images/products/ENC-SAM-A9-V1/01-assembled-welcome.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/01-assembled-welcome.jpg': 800,
    'images/products/ENC-SAM-A9-V1/02-pos-counter.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/02-pos-counter.jpg': 800,
    'images/products/ENC-SAM-A9-V1/03-kit-contents.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/03-kit-contents.jpg': 800,
    'images/products/ENC-SAM-A9-V1/04-assembly-layout.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/04-assembly-layout.jpg': 800,
    'images/products/ENC-SAM-A9-V1/05-button-cutouts-cable-exit.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/05-button-cutouts-cable-exit.jpg': 800,
    'images/products/ENC-SAM-A9-V1/06-rear-vesa.jpg': 1600,
    'images/products/ENC-SAM-A9-V1/w800/06-rear-vesa.jpg': 800
};

function slatesafeImageWidth(url) {
    if (!url || /^https?:\/\//i.test(url)) return 0;
    const key = String(url).split(/[?#]/)[0].replace(/^\/+/, '');
    return SLATESAFE_IMAGE_WIDTHS[key] || 0;
}

function slatesafeSrcset(url) {
    if (!url || /^https?:\/\//i.test(url)) return '';
    const medium = slatesafeRenditionUrl(url, 'w800');
    const mediumWidth = slatesafeImageWidth(medium);
    const fullWidth = slatesafeImageWidth(url);
    if (!medium || !mediumWidth || !fullWidth) return '';
    return `${medium} ${mediumWidth}w, ${url} ${fullWidth}w`;
}

document.addEventListener('alpine:init', () => {
    Alpine.data('productGallery', (productId, selectedVariantId = null, selectedVariantImage = null) => ({
        media: [],
        selectedIndex: 0,
        loading: true,
        error: null,
        userHasInteracted: false,
        currentProductId: productId,
        currentVariantId: selectedVariantId,
        variantImage: selectedVariantImage,

        async init() {
            if (!this.currentProductId) {
                this.error = 'Product ID not provided';
                this.loading = false;
                return;
            }
            await this.loadMedia();
        },

        async loadMedia() {
            if (!this.currentProductId) return;

            this.loading = true;
            try {
                const fetchedMedia = await Alpine.store('cart').fetchProductMedia(this.currentProductId);

                if (this.variantImage && this.variantImage.url) {
                    const variantImageInMedia = fetchedMedia.find((m) =>
                        m.type === 'IMAGE' && m.url === this.variantImage.url
                    );

                    if (!variantImageInMedia) {
                        fetchedMedia.unshift({
                            type: 'IMAGE',
                            url: this.variantImage.url,
                            alt: this.variantImage.alt || '',
                            id: this.variantImage.url,
                            variantId: this.currentVariantId,
                            isVariantImage: true
                        });
                    } else {
                        const index = fetchedMedia.indexOf(variantImageInMedia);
                        if (index > 0) {
                            fetchedMedia.splice(index, 1);
                            fetchedMedia.unshift(variantImageInMedia);
                        }
                    }
                }

                if (fetchedMedia.length > 0) {
                    this.media = fetchedMedia;
                    this.selectedIndex = 0;
                    this.error = null;
                } else {
                    this.error = 'No media found for this product';
                }
            } catch (error) {
                this.error = 'Failed to load product gallery';
                console.error('Gallery error:', error);
            } finally {
                this.loading = false;
            }
        },

        updateVariant(newVariantId, newVariantImage) {
            if (newVariantId !== this.currentVariantId || newVariantImage !== this.variantImage) {
                this.currentVariantId = newVariantId;
                this.variantImage = newVariantImage;
                this.loadMedia();
            }
        },

        selectMedia(index) {
            if (index >= 0 && index < this.media.length) {
                this.userHasInteracted = true;
                this.selectedIndex = index;
                this.$nextTick(() => this.scrollThumbnailIntoView(index));
            }
        },

        // Keep the active thumb in the horizontal scroller. block:'nearest'
        // avoids scrolling the page under the sticky header.
        scrollThumbnailIntoView(index) {
            const root = this.$root;
            if (!root || typeof root.querySelectorAll !== 'function') return;
            const btn = root.querySelectorAll('.gallery-thumbnail')[index];
            if (!btn) return;
            const scroller = btn.parentElement;
            if (!scroller || typeof scroller.getBoundingClientRect !== 'function') {
                btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                return;
            }
            const style = window.getComputedStyle(scroller);
            const horizontal = style.overflowX === 'auto' || style.overflowX === 'scroll';
            if (!horizontal) {
                btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                return;
            }
            const scrollerRect = scroller.getBoundingClientRect();
            const btnRect = btn.getBoundingClientRect();
            const delta = btnRect.left - scrollerRect.left - (scroller.clientWidth - btnRect.width) / 2;
            scroller.scrollTo({ left: Math.max(0, scroller.scrollLeft + delta), behavior: 'smooth' });
        },

        isRemoteCdn(url) {
            return /^https?:\/\//i.test(url || '');
        },

        getOptimizedImageUrl(url) {
            if (!url) return '';
            // First-party files on GitHub Pages do not accept Shopify-style width params.
            if (!this.isRemoteCdn(url)) return url;
            if (url.includes('?')) {
                if (url.includes('width=')) {
                    return url.replace(/width=\d+/, 'width=800');
                }
                return `${url}&width=800`;
            }
            return `${url}?width=800`;
        },

        getThumbnailUrl(url) {
            if (!url) return '';
            if (!this.isRemoteCdn(url)) {
                return slatesafeRenditionUrl(url, 'thumbs') || url;
            }
            if (url.includes('?')) {
                if (url.includes('width=')) {
                    return url.replace(/width=\d+/, 'width=200');
                }
                return `${url}&width=200`;
            }
            return `${url}?width=200`;
        },

        mainSrcset(url) {
            return slatesafeSrcset(url);
        },

        getSelectedMedia() {
            return this.media[this.selectedIndex] || null;
        }
    }));
});
