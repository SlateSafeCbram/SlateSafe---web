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

        // 800px rendition plus the original. Empty for remote URLs.
        mainSrcset(url) {
            if (!url || this.isRemoteCdn(url)) return '';
            const medium = slatesafeRenditionUrl(url, 'w800');
            if (!medium) return '';
            return `${medium} 800w, ${url} 1600w`;
        },

        getSelectedMedia() {
            return this.media[this.selectedIndex] || null;
        }
    }));
});
