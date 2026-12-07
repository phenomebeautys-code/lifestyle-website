/* ============================================================
   Phenomebeauty — shop.js
   ============================================================ */

const SUPABASE_URL  = 'https://papdxjcfimeyjgzmatpl.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBhcGR4amNmaW1leWpnem1hdHBsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcxMDk4NjcsImV4cCI6MjA5MjY4NTg2N30.mn_JsORuYUBtHTqIF2RjY8YUJzY9zJQV0uGFXBvrJRc';

/* —— Image transform ———————————————————————————————————————— */

function transformImage(url, width) {
  if (!url || !url.includes('supabase.co/storage')) return url;
  return url + '?width=' + (width || 400) + '&quality=75&format=webp';
}

/* —— Strip label prefix (e.g. "Scent: Bloom" -> "Bloom") ——— */

function stripPrefix(str) {
  if (!str) return str;
  return str.replace(/^[^:]+:\s*/i, '');
}

/* —— Render structured description ————————————————————————— */

function renderDescription(p) {
  const text         = p.description || '';
  const includesList  = Array.isArray(p['includes'])    ? p['includes'].filter(Boolean)    : [];
  const availableList = Array.isArray(p['available_in']) ? p['available_in'].filter(Boolean) : [];

  const includesHTML = includesList.length
    ? `<p class="desc-avail-label">Includes</p><ul>${includesList.map(i => `<li>${i}</li>`).join('')}</ul>`
    : '';

  const availableHTML = availableList.length
    ? `<p class="desc-avail-label">Available in</p><ul>${availableList.map(i => `<li>${i}</li>`).join('')}</ul>`
    : '';

  return `<div class="product-desc"><p>${text}</p>${includesHTML}${availableHTML}</div>`;
}

/* —— Hero variant note copy ————————————————————————————————— */

const HERO_VARIANT_NOTES = {
  self_care:    'For The Woman Who Shows Up For Herself. Our signature chamomile ritual, created for women who understand that confidence is built through care.',
  professional: 'Our benchmark wax. Luxe delivers the finish professionals put their name behind.',
};

/* —— Cart helpers ———————————————————————————————————————————— */

function loadCart() {
  try {
    const raw = sessionStorage.getItem('pb_cart')
             || localStorage.getItem('pb_cart')
             || '[]';
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch(e) { return []; }
}

function saveCart(cart) {
  try {
    const json = JSON.stringify(cart);
    localStorage.setItem('pb_cart', json);
    sessionStorage.setItem('pb_cart', json);
  } catch(e) {}
}

let cart = loadCart();

function cartTotal() {
  return cart.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 1), 0);
}

/* —— Badge ——————————————————————————————————————————————————— */

let _lastBadgeTotal = null;
function updateBadges() {
  const total = cart.reduce((s, i) => s + (Number(i.qty) || 1), 0);
  document.querySelectorAll('#cartBadge, #heroCartCount').forEach(el => {
    if (!el) return;
    el.textContent = total;
    /* A small bump tells the shopper the item landed in the cart */
    if (_lastBadgeTotal !== null && total > _lastBadgeTotal) {
      el.classList.remove('bump');
      void el.offsetWidth;
      el.classList.add('bump');
    }
  });
  _lastBadgeTotal = total;
  updateStickyBar();
}

/* —— Sticky cart bar ————————————————————————————————————————— */

function buildScbThumb(imageUrl, altText) {
  const wrap = document.createElement('div');
  wrap.className = 'scb-thumb';
  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl; img.alt = altText || ''; img.loading = 'lazy';
    wrap.appendChild(img);
  } else {
    wrap.innerHTML = '<svg class="scb-thumb-placeholder" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
  }
  return wrap;
}

function showStickyBar() {
  const bar = document.getElementById('stickyCartBar');
  if (!bar) return;
  bar.classList.add('visible');
  document.body.classList.add('cart-bar-active');
}

function updateStickyBar() {
  const bar      = document.getElementById('stickyCartBar');
  const thumbsEl = document.getElementById('scbThumbs');
  const countEl  = document.getElementById('scbCount');
  const totalEl  = document.getElementById('scbTotal');
  if (!bar) return;

  if (!cart.length) {
    bar.classList.remove('visible');
    document.body.classList.remove('cart-bar-active');
    return;
  }

  showStickyBar();

  if (thumbsEl) {
    thumbsEl.innerHTML = '';
    const MAX_THUMBS = 3;
    const shown = cart.slice(0, MAX_THUMBS);
    shown.forEach(item => thumbsEl.appendChild(buildScbThumb(item.image, item.name)));
    if (cart.length > MAX_THUMBS) {
      const more = document.createElement('div');
      more.className = 'scb-thumb-more';
      more.textContent = '+' + (cart.length - MAX_THUMBS);
      thumbsEl.appendChild(more);
    }
  }

  const totalQty = cart.reduce((s, i) => s + (Number(i.qty) || 1), 0);
  if (countEl) countEl.textContent = totalQty + (totalQty === 1 ? ' item' : ' items');
  if (totalEl) totalEl.textContent = 'R' + cartTotal().toFixed(2);
}

/* —— Checkout navigation — saves cart before leaving ————————— */

function cartBlocked() {
  if (!window._allProducts || !window.PBCartStock) return [];
  return PBCartStock.problems(cart, window._allProducts);
}

function goToCheckout() {
  if (cartBlocked().length) { renderCartDrawer(); return; }
  saveCart(cart);
  window.location.href = 'checkout.html';
}

/* —— Sticky cart expanded panel —————————————————————————— */

function renderStickyExpanded() {
  const container = document.getElementById('scbExpanded');
  if (!container) return;

  if (!cart.length) {
    container.innerHTML = '';
    container.classList.remove('open');
    container.setAttribute('aria-hidden', 'true');
    return;
  }

  const items = cart.map((item, idx) => `
    <div class="scb-line">
      <img class="scb-line-img" src="${item.image || ''}" alt="${item.name || ''}" loading="lazy" />
      <div class="scb-line-info">
        <div class="scb-line-name">${item.name || 'Product'}</div>
        ${item.variant ? `<div class="scb-line-variant">${stripPrefix(item.variant)}</div>` : ''}
      </div>
      <div class="scb-line-qty">
        <button type="button" class="scb-qty-btn" onclick="changeCartQty(${idx},-1)" aria-label="Decrease quantity">-</button>
        <span class="scb-qty-val">${item.qty}</span>
        <button type="button" class="scb-qty-btn" onclick="changeCartQty(${idx},1)" aria-label="Increase quantity">+</button>
      </div>
      <div class="scb-line-price">R${((Number(item.price)||0)*(Number(item.qty)||1)).toFixed(2)}</div>
    </div>`).join('');

  const subtotal = cartTotal();

  container.innerHTML = `
    <div class="scb-expanded-items">${items}</div>
    <div class="scb-expanded-footer">
      <div class="scb-expanded-subtotal">
        <span>Subtotal</span>
        <span>R${subtotal.toFixed(2)}</span>
      </div>
      <p class="scb-expanded-note">Delivery calculated at checkout</p>
      <button type="button" class="btn btn-primary scb-checkout-btn" onclick="goToCheckout()">Checkout</button>
    </div>`;
}

function toggleStickyCart() {
  const container = document.getElementById('scbExpanded');
  if (!container) return;
  const isOpen = container.classList.contains('open');
  if (isOpen) {
    container.classList.remove('open');
    container.setAttribute('aria-hidden', 'true');
  } else {
    renderStickyExpanded();
    container.classList.add('open');
    container.setAttribute('aria-hidden', 'false');
  }
}

/* —— Close expanded panel on outside click —————————————————— */

document.addEventListener('click', function(e) {
  const container = document.getElementById('scbExpanded');
  const toggleBtn = document.getElementById('scbToggleBtn');
  if (!container || !container.classList.contains('open')) return;
  if (container.contains(e.target) || (toggleBtn && toggleBtn.contains(e.target))) return;
  container.classList.remove('open');
  container.setAttribute('aria-hidden', 'true');
});

/* —— Cart drawer ———————————————————————————————————————————— */

function buildCartThumb(imageUrl, altText, size) {
  const thumb = document.createElement('div');
  thumb.className = 'cart-item-thumb';
  thumb.style.width = size + 'px'; thumb.style.height = size + 'px';
  if (imageUrl) {
    const img = document.createElement('img');
    img.src = imageUrl; img.alt = altText || ''; img.loading = 'lazy';
    thumb.appendChild(img);
  } else {
    thumb.innerHTML = '<svg class="cart-item-thumb-placeholder" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
  }
  return thumb;
}

function renderCartDrawer() {
  const itemsEl    = document.getElementById('cartItems');
  const footerEl   = document.getElementById('cartFooter');
  const subtotalEl = document.getElementById('subtotalDisplay');
  if (!itemsEl) return;
  if (!cart.length) {
    itemsEl.innerHTML = '<p class="cart-empty">Your cart is empty.</p>';
    if (footerEl) footerEl.style.display = 'none';
    return;
  }
  if (footerEl) footerEl.style.display = '';
  if (subtotalEl) subtotalEl.textContent = 'R' + cartTotal().toFixed(2);
  if (window.PBFreeDelivery) PBFreeDelivery.renderNote(document.getElementById('deliveryNote'), cartTotal());
  itemsEl.innerHTML = '';
  const blocked = {};
  cartBlocked().forEach(b => { blocked[b.index] = b.reason; });
  const hasBlocked = Object.keys(blocked).length > 0;
  document.querySelectorAll('.cart-primary-cta, .scb-checkout-btn').forEach(btn => {
    btn.disabled = hasBlocked;
    btn.setAttribute('aria-disabled', hasBlocked ? 'true' : 'false');
  });
  cart.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'cart-item' + (blocked[idx] ? ' cart-item--blocked' : '');
    const thumb = buildCartThumb(item.image, item.name, 72);
    row.appendChild(thumb);
    const info = document.createElement('div');
    info.className = 'cart-item-info';
    const variantDisplay = [stripPrefix(item.variant), stripPrefix(item.size)].filter(Boolean).join(' / ') || '';
    info.innerHTML = `
      <div class="cart-item-name">${item.name || 'Product'}</div>
      <div class="cart-item-variant">${variantDisplay}</div>
      <div class="cart-item-price">R${((Number(item.price)||0)*(Number(item.qty)||1)).toFixed(2)}</div>
      ${blocked[idx] ? `<div class="cart-item-note" role="status">${blocked[idx]} Remove it to check out.</div>` : ''}
      <div class="cart-item-qty">
        <button class="qty-btn" onclick="changeQty(${idx},-1)" aria-label="Decrease quantity">&#8722;</button>
        <span class="qty-num">${item.qty || 1}</span>
        <button class="qty-btn" onclick="changeQty(${idx},1)" aria-label="Increase quantity">&#43;</button>
      </div>`;
    row.appendChild(info);
    itemsEl.appendChild(row);
  });
}

function changeCartQty(idx, delta) {
  if (!cart[idx]) return;
  const current = Number(cart[idx].qty) || 1;
  const next = current + delta;
  if (next <= 0) {
    cart.splice(idx, 1);
  } else {
    cart[idx].qty = next;
  }
  saveCart(cart);
  renderCartDrawer();
  updateBadges();
  const expanded = document.getElementById('scbExpanded');
  if (expanded?.classList.contains('open')) renderStickyExpanded();
}

function changeQty(idx, delta) {
  changeCartQty(idx, delta);
}

function removeItem(idx) {
  changeCartQty(idx, -999);
}

function openCart() {
  renderCartDrawer();
  document.getElementById('cartDrawer')?.classList.add('open');
  document.getElementById('overlay')?.classList.add('open');
  document.body.classList.add('cart-open');
  document.body.style.overflow = 'hidden';
}

function closeCart() {
  document.getElementById('cartDrawer')?.classList.remove('open');
  document.getElementById('overlay')?.classList.remove('open');
  document.body.classList.remove('cart-open');
  document.body.style.overflow = '';
}

/* —— Add to cart ———————————————————————————————————————————— */

function getVariantImage(p, variant) {
  if (!variant || !p.variants) return (p.image_urls?.[0] || p.image_url || '');
  const vObj = p.variants.find(v => (v.name || v.label || v.value || '') === variant);
  return vObj?.image || p.image_urls?.[0] || p.image_url || '';
}

function addToCartFromDetail(pid) {
  const panel = document.getElementById('pdpPanel');
  const p = findProduct(pid);
  if (!p || !panel) return;

  const variantEl = panel.querySelector('.pdp-thumb-col.active') || panel.querySelector('.v-pill.active');
  const sizeEl    = panel.querySelector('.s-pill.active');
  const variant   = variantEl?.dataset.variant || '';
  const sizeName  = sizeEl?.dataset.size       || '';
  if (window.PBCartStock && PBCartStock.lineProblem({ productId: pid, variant }, [p])) return;

  let unitPrice = Number(p.price) || 0;
  if (variant && p.variants) {
    const vObj = p.variants.find(v => (v.name || v.label || v.value || '') === variant);
    if (vObj && vObj.price != null) unitPrice = Number(vObj.price);
  }
  if (sizeName && p.sizes) {
    const sObj = p.sizes.find(s => (s.name || s.label || s.value || '') === sizeName);
    if (sObj && sObj.price != null) unitPrice = Number(sObj.price);
  }

  const imageUrl = getVariantImage(p, variant);
  const key      = `${pid}__${variant}__${sizeName}`;
  const ex       = cart.find(i => i.key === key);
  if (ex) { ex.qty++; if (!ex.image && imageUrl) ex.image = imageUrl; }
  else cart.push({ key, productId: pid, name: p.name, variant: variant || '', size: sizeName || '', price: unitPrice, qty: 1, image: imageUrl || '' });

  saveCart(cart);
  updateBadges();
  showStickyBar();
  if (window.PBTrack) PBTrack.event('add_to_cart', { product_id: pid });

  const btn = panel.querySelector('.pdp-atc-btn');
  if (btn) {
    const orig = btn.innerHTML;
    btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Added to Cart';
    btn.disabled = true;
    setTimeout(() => {
      btn.innerHTML = orig;
      btn.disabled = false;
      closeProductDetail();
    }, 1500);
  }
}

function addToCart(pid, cardEl) {
  const p = findProduct(pid);
  if (!p) return;
  const variantEl = cardEl.querySelector('.pdp-thumb-col.active');
  const sizeEl    = cardEl.querySelector('.s-pill.active');
  const variant   = variantEl?.dataset.variant || '';
  const sizeName  = sizeEl?.dataset.size       || '';
  if (window.PBCartStock && PBCartStock.lineProblem({ productId: pid, variant }, [p])) return;
  let unitPrice = Number(p.price) || 0;
  if (variant && p.variants) {
    const vObj = p.variants.find(v => (v.name || v.label || v.value || '') === variant);
    if (vObj && vObj.price != null) unitPrice = Number(vObj.price);
  }
  if (sizeName && p.sizes) {
    const sObj = p.sizes.find(s => (s.name || s.label || s.value || '') === sizeName);
    if (sObj && sObj.price != null) unitPrice = Number(sObj.price);
  }
  const imageUrl = getVariantImage(p, variant);
  const key      = `${pid}__${variant}__${sizeName}`;
  const ex       = cart.find(i => i.key === key);
  if (ex) { ex.qty++; if (!ex.image && imageUrl) ex.image = imageUrl; }
  else cart.push({ key, productId: pid, name: p.name, variant: variant || '', size: sizeName || '', price: unitPrice, qty: 1, image: imageUrl || '' });
  saveCart(cart); updateBadges(); showStickyBar();
  if (window.PBTrack) PBTrack.event('add_to_cart', { product_id: pid });
}

/* —— Product Detail Panel ——————————————————————————————————— */

let _pdpCurrentPid = null;

function openProductDetail(pid) {
  const p = findProduct(pid);
  if (!p) return;
  _pdpCurrentPid = pid;
  if (window.PBTrack) PBTrack.event('product_view', { product_id: pid });

  const panel   = document.getElementById('pdpPanel');
  const overlay = document.getElementById('pdpOverlay');
  const inner   = document.getElementById('pdpInner');
  if (!panel || !inner) return;

  const images    = Array.isArray(p.image_urls) ? p.image_urls.filter(Boolean) : (p.image_url ? [p.image_url] : []);
  const available = p.active === true &&
    p.availability !== 'coming_soon' &&
    p.availability !== 'out_of_stock' &&
    p.availability !== 'unavailable';
  const price      = Number(p.price) || 0;
  const priceLabel = price > 0 ? `R${price.toFixed(2)}` : 'Coming Soon';

  let heroVariantIdx = -1;
  if (p.hero_segment === 'self_care' && Array.isArray(p.variants)) {
    heroVariantIdx = p.variants.findIndex(v => /calm/i.test(v.name || v.label || v.value || ''));
  } else if (p.hero_segment === 'professional' && Array.isArray(p.variants)) {
    heroVariantIdx = p.variants.findIndex(v => /luxe/i.test(v.name || v.label || v.value || ''));
  }

  const activeIdx = heroVariantIdx >= 0 ? heroVariantIdx : 0;

  const heroVariantObj = heroVariantIdx >= 0 && p.variants ? p.variants[heroVariantIdx] : null;
  const heroImgSrc = heroVariantObj?.image
    ? heroVariantObj.image
    : (images[activeIdx] || images[0] || '');

  const heroHTML = heroImgSrc
    ? `<img class="pdp-hero-img" id="pdpHeroImg" src="${transformImage(heroImgSrc, 800)}" alt="${p.name || ''}" loading="eager" width="800" height="533" />`
    : `<div class="pdp-hero-img pdp-hero-placeholder"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="1" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>`;

  let thumbsHTML = '';
  if (images.length > 1) {
    const cols = images.map((img, i) => {
      const variantObj   = p.variants && p.variants[i] ? p.variants[i] : null;
      const variantRaw   = variantObj ? (variantObj.name || variantObj.label || variantObj.value || '') : '';
      const variantLabel = variantRaw ? stripPrefix(variantRaw) : '';
      const isActive     = i === activeIdx;
      const isHero       = i === heroVariantIdx;
      const activeClass  = isActive ? ' active' : '';
      const heroClass    = isHero   ? ' hero-variant' : '';
      const outClass     = (variantObj && variantObj.in_stock === false) ? ' out-of-stock' : '';
      const thumbImgSrc  = isHero && variantObj?.image ? variantObj.image : img;
      const labelHTML    = variantLabel
        ? `<span class="pdp-thumb-label">${variantLabel}</span>`
        : '';
      const oosHTML      = (variantObj && variantObj.in_stock === false)
        ? `<span class="pdp-thumb-oos-badge">Out of Stock</span>`
        : '';
      return {
        isHero,
        html: `<div class="pdp-thumb-col${activeClass}${heroClass}${outClass}" data-variant="${variantRaw}" data-img="${transformImage(isHero && variantObj?.image ? variantObj.image : img, 800)}" onclick="pdpSelectThumbCol(this,'${pid}')" role="button" tabindex="0" aria-label="${variantLabel || ('Image ' + (i+1))}" aria-pressed="${isActive}">
        <div class="pdp-thumb-img-wrap">
          <img src="${transformImage(thumbImgSrc, 120)}" alt="" loading="lazy" width="120" height="80" />
        </div>
        ${oosHTML}
        ${labelHTML}
      </div>`
      };
    });

    const heroColIdx = cols.findIndex(c => c.isHero);
    if (heroColIdx > 0) {
      const [heroCol] = cols.splice(heroColIdx, 1);
      cols.unshift(heroCol);
    }

    thumbsHTML = `<div class="pdp-thumbs" role="list">${cols.map(c => c.html).join('')}</div>`;
  }

  let sizeHTML = '';
  if (p.sizes && p.sizes.length) {
    const pills = p.sizes.map((s, si) => {
      const raw      = s.name || s.label || s.value || ('Size ' + (si+1));
      const label    = stripPrefix(raw);
      const actClass = si === 0 ? ' active' : '';
      return `<button class="s-pill${actClass}" data-size="${raw}" onclick="pdpSelectSize(this,'${pid}')">${label}</button>`;
    }).join('');
    sizeHTML = `<div class="pdp-option-group"><div class="pdp-option-label">Size</div><div class="pill-group">${pills}</div></div>`;
  }

  let variantHTML = '';
  if (p.variants && p.variants.length && images.length <= 1) {
    const pills = p.variants.map((v, vi) => {
      const raw      = v.name || v.label || v.value || ('Option ' + (vi+1));
      const label    = stripPrefix(raw);
      const outClass = (v.stock != null && v.stock <= 0) ? ' out-of-stock' : '';
      const actClass = vi === 0 && !outClass ? ' active' : '';
      return `<button class="v-pill${actClass}${outClass}" data-variant="${raw}" onclick="pdpSelectVariant(this,'${pid}')" ${outClass ? 'aria-disabled="true" tabindex="-1"' : ''}>${label}</button>`;
    }).join('');
    variantHTML = `<div class="pdp-option-group"><div class="pdp-option-label">Variant</div><div class="pill-group">${pills}</div></div>`;
  }

  /* A collection product is labelled by its collection, so the two ranges never read as one. */
  const catLabel = COLLECTIONS.find(c => c.key === p.collection)?.label || p.category;
  const catHTML  = catLabel ? `<div class="pdp-category">${catLabel}</div>` : '';
  const descHTML = renderDescription(p);

  const heroIsActive    = heroVariantIdx >= 0;
  const noteText        = heroIsActive ? (HERO_VARIANT_NOTES[p.hero_segment] || '') : '';
  const noteHTML        = noteText ? `<p class="pdp-hero-variant-note">${noteText}</p>` : '';
  const imageBlockClass = heroIsActive ? 'pdp-image-block hero-product' : 'pdp-image-block';

  /* Determine initial ATC button state based on the default active variant */
  const defaultVariantObj = p.variants && p.variants[activeIdx] ? p.variants[activeIdx] : null;
  const defaultVariantInStock = !defaultVariantObj || defaultVariantObj.in_stock !== false;
  const atcAvailable = available && defaultVariantInStock;

  const perks      = kitPerks(p);
  const saving     = kitSaving(p);
  const perksHTML  = RITUAL_KITS[pid]
    ? `<p class="pdp-perks"><strong>Bundle &amp; Save</strong>${perks.length ? ' &middot; ' + perks.map(esc).join(' &middot; ') : ''}${saving ? `<br>The two jars bought separately: R${(minPrice(p) + saving).toFixed(2)}.` : ''}</p>`
    : '';
  /* A low-pressure way to ask first, or to hear about a product that is not on sale yet. */
  const askText    = available ? `Hi, I have a question about ${p.name}.` : `Hi, please tell me when ${p.name} is available.`;
  const askHTML    = `<p class="pdp-ask"><a class="link" href="https://wa.me/27745115725?text=${encodeURIComponent(askText)}" target="_blank" rel="noopener noreferrer">${available ? 'Not sure? Ask us on WhatsApp' : 'Tell me when it is here'}</a></p>`
    + (available ? '<p class="pdp-trust">Secure checkout by Yoco. Delivery calculated at checkout.</p>' : '');
  const inCollection = COLLECTIONS.find(c => c.key === p.collection);
  const storyHTML  = inCollection ? `<a class="link-go pdp-story" href="${inCollection.story}">Discover the story</a>` : '';
  const deliveryHTML = inCollection
    ? `<div class="pdp-delivery" id="pdpDelivery"${atcAvailable ? '' : ' hidden'}><strong>Get it by ${getItByDate()}.</strong><span>Hand-packed with care and made in small batches. Your order will arrive within 7 days.</span></div>`
    : '';

  inner.innerHTML = `
    <div class="pdp-scroll-area">
      <div class="${imageBlockClass}">
        ${heroHTML}
        ${thumbsHTML}
      </div>
      <div class="pdp-content">
        ${catHTML}
        <h2 class="pdp-name">${p.name || 'Product'}</h2>
        ${noteHTML}
        ${perksHTML}
        ${descHTML}
        ${variantHTML}
        ${sizeHTML}
        ${askHTML}
        ${storyHTML}
        <div class="pdp-spacer"></div>
      </div>
    </div>
    ${deliveryHTML}
    <div class="pdp-footer">
      <div class="pdp-footer-price" id="pdpFooterPrice">${priceLabel}</div>
      <button class="pdp-atc-btn" onclick="addToCartFromDetail('${pid}')" ${atcAvailable ? '' : 'disabled aria-disabled="true"'}>
        ${atcAvailable ? 'Add to Cart' : (available ? 'Out of Stock' : 'Unavailable')}
      </button>
    </div>`;

  panel.querySelector('.pdp-close-btn')?.remove();
  const closeBtn = document.createElement('button');
  closeBtn.className = 'pdp-close-btn';
  closeBtn.setAttribute('aria-label', 'Close product detail');
  closeBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  closeBtn.addEventListener('click', closeProductDetail);
  panel.appendChild(closeBtn);

  /* ─── FIX: show the overlay and enable interactions ─── */
  if (overlay) {
    overlay.style.display       = 'block';
    overlay.style.pointerEvents = 'auto';
  }
  overlay?.classList.add('open');
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  document.body.classList.add('pdp-open');
  document.body.style.overflow = 'hidden';

  setTimeout(() => closeBtn.focus(), 120);
}

function closeProductDetail() {
  const panel   = document.getElementById('pdpPanel');
  const overlay = document.getElementById('pdpOverlay');
  panel?.classList.remove('open');

  /* ─── FIX: fully remove the overlay from layout so it can't block clicks ─── */
  if (overlay) {
    overlay.classList.remove('open');
    overlay.style.display       = 'none';
    overlay.style.pointerEvents = 'none';
  }

  panel?.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('pdp-open');
  document.body.style.overflow = '';
  _pdpCurrentPid = null;
}

function pdpSelectThumbCol(col, pid) {
  const thumbs = col.closest('.pdp-thumbs');
  if (!thumbs) return;
  thumbs.querySelectorAll('.pdp-thumb-col').forEach(c => {
    c.classList.remove('active');
    c.setAttribute('aria-pressed', 'false');
  });
  col.classList.add('active');
  col.setAttribute('aria-pressed', 'true');
  const src = col.dataset.img;
  const heroImg = document.getElementById('pdpHeroImg');
  if (heroImg && src) heroImg.src = src;

  const imageBlock = thumbs.closest('.pdp-image-block') ||
                     document.querySelector('#pdpInner .pdp-image-block');
  const noteEl     = document.querySelector('#pdpInner .pdp-hero-variant-note');
  const isHeroCol  = col.classList.contains('hero-variant');

  if (imageBlock) {
    imageBlock.classList.toggle('hero-product', isHeroCol);
  }
  if (noteEl) {
    noteEl.style.display = isHeroCol ? '' : 'none';
  }

  const p = findProduct(pid);
  if (p) pdpUpdatePrice(pid);
  pdpUpdateAtcBtn(pid);
}

function pdpSelectImage(btn, src) {
  const heroImg = document.getElementById('pdpHeroImg');
  if (heroImg) { heroImg.src = src; }
  btn.closest('.pdp-thumbs')?.querySelectorAll('.pdp-thumb').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
}

function pdpSelectVariant(btn, pid) {
  btn.closest('.pill-group')?.querySelectorAll('.v-pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  const p = findProduct(pid);
  if (p) {
    const variant = btn.dataset.variant || '';
    const heroImg = document.getElementById('pdpHeroImg');
    if (heroImg) heroImg.src = transformImage(getVariantImage(p, variant), 800);
  }
  pdpUpdatePrice(pid);
  pdpUpdateAtcBtn(pid);
}

function pdpSelectSize(btn, pid) {
  btn.closest('.pill-group')?.querySelectorAll('.s-pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  pdpUpdatePrice(pid);
}

function pdpUpdatePrice(pid) {
  const panel = document.getElementById('pdpPanel');
  const p = findProduct(pid);
  if (!p || !panel) return;
  const thumbColEl = panel.querySelector('.pdp-thumb-col.active');
  const vPillEl    = panel.querySelector('.v-pill.active');
  const sizeEl     = panel.querySelector('.s-pill.active');
  const variant    = thumbColEl?.dataset.variant || vPillEl?.dataset.variant || '';
  const sizeName   = sizeEl?.dataset.size || '';
  let price = Number(p.price) || 0;
  if (variant && p.variants) { const vObj = p.variants.find(v => (v.name || v.label || v.value || '') === variant); if (vObj && vObj.price != null) price = Number(vObj.price); }
  if (sizeName && p.sizes)   { const sObj = p.sizes.find(s => (s.name || s.label || s.value || '') === sizeName);   if (sObj && sObj.price != null) price = Number(sObj.price); }
  const label = price > 0 ? 'R' + price.toFixed(2) : 'Coming Soon';
  const footerPriceEl = document.getElementById('pdpFooterPrice');
  if (footerPriceEl) footerPriceEl.textContent = label;
}

/* —— Update ATC button state based on selected variant in_stock —— */

function pdpUpdateAtcBtn(pid) {
  const panel = document.getElementById('pdpPanel');
  const p = findProduct(pid);
  if (!p || !panel) return;
  const btn = panel.querySelector('.pdp-atc-btn');
  if (!btn) return;
  const chosenEl   = panel.querySelector('.pdp-thumb-col.active') || panel.querySelector('.v-pill.active');
  const variantRaw = chosenEl?.dataset.variant || '';
  const vObj = variantRaw && p.variants
    ? p.variants.find(v => (v.name || v.label || v.value || '') === variantRaw)
    : null;
  const variantInStock = !vObj || vObj.in_stock !== false;
  const available = p.active === true && !['coming_soon', 'out_of_stock', 'unavailable'].includes(p.availability);
  const delivery = document.getElementById('pdpDelivery');
  if (delivery) delivery.hidden = !(available && variantInStock);
  if (!available) {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Unavailable';
  } else if (variantInStock) {
    btn.disabled = false;
    btn.removeAttribute('aria-disabled');
    btn.textContent = 'Add to Cart';
  } else {
    btn.disabled = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Out of Stock';
  }
}

/* keyboard close */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && _pdpCurrentPid) closeProductDetail();
});

/* —— Segment logic ——————————————————————————————————————————— */

const SEGMENT_KEY = 'pb_segment';

function getSegment() {
  return localStorage.getItem(SEGMENT_KEY) || null;
}

/* Find a product in the current (filtered) list, falling back to the full
   catalogue so deep links like shop.html?product=ID work under any filter. */
function findProduct(pid) {
  const match = x => String(x.id) === String(pid);
  return window._products?.find(match) || window._allProducts?.find(match) || null;
}

/* Filter chips: All / Self-Care / Professional (null = All) */
function _setToggleState(segment) {
  document.querySelectorAll('[data-segment-btn]').forEach(btn => {
    const value = btn.dataset.segmentBtn === 'all' ? null : btn.dataset.segmentBtn;
    btn.setAttribute('aria-pressed', String(value === segment));
  });
}

/* Escape text before it goes into innerHTML */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* Lowest price a customer could pay for this product (base, variant or size) */
function minPrice(p) {
  const candidates = [Number(p.price) || 0];
  (p.variants || []).forEach(v => { if (v.price != null) candidates.push(Number(v.price)); });
  (p.sizes || []).forEach(s => { if (s.price != null) candidates.push(Number(s.price)); });
  const positive = candidates.filter(n => n > 0);
  return positive.length ? Math.min(...positive) : 0;
}

/* —— Filter cached products and re-render — no network call —— */

function filterAndRender(segment) {
  const all = window._allProducts;
  if (!all) return;
  let filtered = all;
  if (segment) {
    filtered = all.filter(p => !p.market || p.market === segment);
  }
  renderProducts(filtered);
}

/* —— Update the bubble heading text after segment selection —— */

function _updateBubbleHeading(segment) {
  const whoLabel = document.getElementById('shopHeroWho');
  if (!whoLabel) return;
  if (segment === 'self_care') {
    whoLabel.textContent = 'Shopping for: Self-Care';
  } else if (segment === 'professional') {
    whoLabel.textContent = 'Shopping for: Professionals';
  } else {
    whoLabel.textContent = 'Browsing the full collection';
  }
}

/* Filter by segment. null = All. The choice is remembered for returning visitors. */
function selectSegment(segment) {
  if (segment === 'gift_cards') {
    /* Gift cards are a view, not a product filter, so the saved filter is left alone. */
    _setToggleState(segment);
    updateShopHero(segment);
    return;
  }
  if (segment) {
    localStorage.setItem(SEGMENT_KEY, segment);
  } else {
    localStorage.removeItem(SEGMENT_KEY);
  }
  _setToggleState(segment);
  updateShopHero(segment);
  if (window._allProducts) {
    filterAndRender(segment);
  } else {
    fetchProducts();
  }
}

function browseAll() {
  selectSegment(null);
}

function resetSegment() {
  localStorage.removeItem(SEGMENT_KEY);
  document.body.classList.remove('segment-chosen');
  window._allProducts = null;
  window._products = null;
  const grid = document.getElementById('productGrid');
  if (grid) grid.innerHTML = '';
  const mount = document.getElementById('segmentSelectorMount');
  if (mount) mount.style.display = '';
  const prompt = document.getElementById('heroSubPrompt');
  if (prompt) prompt.classList.remove('hidden');
  const whoLabel = document.getElementById('shopHeroWho');
  if (whoLabel) {
    whoLabel.textContent = 'Who are you shopping for?';
    whoLabel.style.display = '';
  }
  document.getElementById('segmentActiveBar')?.classList.remove('visible');
  _setToggleState(null);
  updateShopHero(null);
}

function applySegment(segment) {
  const bar = document.getElementById('segmentActiveBar');
  if (segment) {
    bar?.classList.add('visible');
  } else {
    bar?.classList.remove('visible');
  }
  _setToggleState(segment);
  updateShopHero(segment);
}

function updateShopHero(segment) {
  document.body.dataset.segment = segment || 'all';
  const giftView = segment === 'gift_cards';
  const pane = document.getElementById('giftCardsPane');
  if (pane) pane.hidden = !giftView;
  const grid = document.getElementById('productGrid');
  if (grid) grid.hidden = giftView;
  /* Gift cards get their own hero photo; every other view keeps the product photo. */
  const heroImg = document.getElementById('shopHeroImg');
  if (heroImg) {
    if (!heroImg.dataset.productSrc) { heroImg.dataset.productSrc = heroImg.src; heroImg.dataset.productAlt = heroImg.alt; }
    const src = giftView ? 'assets/gift-cards-hero.webp' : heroImg.dataset.productSrc;
    if (heroImg.getAttribute('src') !== src) heroImg.setAttribute('src', src);
    heroImg.alt = giftView ? 'Two friends sharing a secret' : heroImg.dataset.productAlt;
    heroImg.style.objectPosition = giftView ? 'center 30%' : '';
  }
  const heroTitle = document.getElementById('shopHeroTitle');
  const heroDesc  = document.getElementById('shopHeroDesc');
  if (!heroTitle || !heroDesc) return;
  /* Each line is wrapped for the site's line reveal. The space between lines keeps the text readable. */
  const setTitle = (...lines) => {
    heroTitle.innerHTML = lines.map(l => `<span class="line"><span>${l}</span></span>`).join(' ');
  };
  if (segment === 'gift_cards') {
    setTitle('Give the gift', 'of self-care.');
    heroDesc.textContent = 'Gift cards for products in our online shop, emailed straight to them.';
  } else if (segment === 'self_care') {
    setTitle('Your Routine.', 'Your Rules.');
    heroDesc.textContent = 'Self-care for your routine. Made for busy days.';
  } else if (segment === 'professional') {
    setTitle('Built for', 'Professionals.');
    heroDesc.textContent = 'Supplies for the pros who care for others.';
  } else {
    setTitle('The Phenome', 'Collection');
    heroDesc.textContent = 'Self-care for your routine. Supplies for the pros who care for others.';
  }
}

/* —— Product rendering ——————————————————————————————————————— */

function renderSkeletons(n) {
  const grid = document.getElementById('productGrid');
  if (!grid) return;
  grid.innerHTML = Array(n).fill(0).map(() => `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton-tile-img"></div>
      <div class="skeleton-body" style="padding:10px 0 0">
        <div class="skeleton-line" style="height:11px;width:40%;margin-bottom:6px"></div>
        <div class="skeleton-line" style="height:16px;width:70%"></div>
      </div>
    </div>`).join('');
}

function renderProducts(products) {
  window._products = products;
  const grid = document.getElementById('productGrid');
  if (!grid) return;

  if (!products.length) {
    grid.innerHTML = '<div class="shop-error"><p>No products found.</p></div>';
    return;
  }

  const groups = groupForSegment(products, document.body.dataset.segment);
  let idx = 0;
  const reviews = reviewGroups();
  /* Each market's reviews come straight after its last product group. */
  const lastOf = {};
  groups.forEach((g, i) => { if (g.market) lastOf[g.market] = i; });
  grid.innerHTML = groups.map((group, gi) => {
    const head = group.label
      ? `<div class="collection-head"><h3>${group.label}</h3>${group.note ? `<p>${group.note}</p>` : ''}${group.story ? `<a class="link-go collection-story" href="${group.story}">Discover the story</a>` : ''}</div>`
      : '';
    const tiles = group.items.map(p => tileHTML(p, idx++)).join('');
    /* Bands use the site's shared band and sheet classes. Body and Professional overlap the band above. */
    const cls = ['collection', group.tone && `collection--${group.tone}`, group.tone && 'band',
      (group.tone === 'body' || group.tone === 'professional') && 'band--sheet'].filter(Boolean).join(' ');
    const label = group.label ? ` aria-label="${esc(group.label)}"` : '';
    const section = `<section class="${cls}"${label} data-reveal="mask">${head}<div class="collection-grid">${tiles}</div></section>`;
    const slot = group.market && lastOf[group.market] === gi && reviews[group.market]
      ? `<section class="collection collection--reviews band band--paper band--sheet" data-review-slot="${group.market}" aria-label="${group.market === 'professional' ? 'Reviews from professionals' : 'Self-care reviews'}"></section>`
      : '';
    return section + slot;
  }).join('');
  grid.querySelectorAll('[data-review-slot]').forEach(slot => slot.appendChild(reviews[slot.dataset.reviewSlot]));
  /* The reviews now sit with the products, so the separate reviews band is not needed. */
  const band = document.getElementById('reviewsBand');
  if (band) band.hidden = true;
  /* Sections are added after the page loads, so hand them to the site's reveal system. */
  if (window.PB && typeof window.PB.reveal === 'function') {
    grid.querySelectorAll('[data-reveal]').forEach(el => window.PB.reveal(el));
  }

  updateBadges();
}

/* Self-care is shown as two collections. Other segments render as one group. */
const COLLECTIONS = [
  { key: 'intimate', tone: 'intimate', label: 'Intimate Collection', note: 'Specialised care, thoughtfully formulated for intimate-area skin. External use only.', story: 'collections.html#intimate' },
  { key: 'body', tone: 'body', label: 'Body Collection', note: 'Everyday body care. Not intended for intimate areas.', story: 'collections.html#body' },
];

/* Ritual kits and the two products each one pairs. Used for the Bundle & Save badge. */
const RITUAL_KITS = {
  'refine-restore-ritual-kit': ['refine-exfoliating-scrub', 'restore-moisturising-cream'],
  'body-ritual-kit': ['body-refine-exfoliating-scrub', 'body-restore-moisturising-cream'],
};

/* The saving comes from live prices, so it never states a figure that is not true. */
function kitSaving(p) {
  const parts = RITUAL_KITS[p.id];
  if (!parts) return 0;
  const kit = minPrice(p);
  const prices = parts.map(id => { const x = findProduct(id); return x ? minPrice(x) : 0; });
  if (!kit || prices.some(v => !v)) return 0;
  return Math.max(0, Math.round((prices[0] + prices[1] - kit) * 100) / 100);
}

/* "Save R20.00" and "Free exfoliating gloves". The gift shows only when the kit lists gloves. */
function kitPerks(p) {
  if (!RITUAL_KITS[p.id]) return [];
  const saving = kitSaving(p);
  const gloves = (p.includes || []).some(i => /glove/i.test(i));
  return [saving ? `Save R${saving.toFixed(2)}` : '', gloves ? 'Free exfoliating gloves' : ''].filter(Boolean);
}

/* Today in South Africa plus seven calendar days, weekends included. */
function getItByDate(now = new Date()) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg' }).format(now).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 7)).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const PRO_NOTE = 'Supplies for the pros who care for others.';

/* The review groups from the page, kept so they can be moved next to their products on every render. */
let _reviewNodes = null;
function reviewGroups() {
  if (!_reviewNodes) {
    _reviewNodes = {};
    document.querySelectorAll('#reviewsBand [data-review-group]').forEach(el => { _reviewNodes[el.dataset.reviewGroup] = el; });
  }
  return _reviewNodes;
}

/* Self-care products split into the two collections. Anything without a collection goes last. */
function selfCareGroups(products) {
  const groups = COLLECTIONS.map(d => ({ ...d, market: 'self_care', items: products.filter(p => p.collection === d.key) }));
  const rest = products.filter(p => !COLLECTIONS.some(d => d.key === p.collection));
  if (rest.length) groups.push({ market: 'self_care', items: rest });
  return groups.filter(g => g.items.length);
}

/* "All": self-care collections first, then professional, then anything else.
   "Self-care" and "Professional" each show one group. */
function groupForSegment(products, segment) {
  if (segment === 'self_care') return selfCareGroups(products);
  if (segment === 'professional') return [{ label: 'Professional', tone: 'professional', market: 'professional', note: PRO_NOTE, items: products }];
  const pro = products.filter(p => p.market === 'professional');
  const other = products.filter(p => p.market !== 'self_care' && p.market !== 'professional');
  const groups = selfCareGroups(products.filter(p => p.market === 'self_care'));
  if (pro.length) groups.push({ label: 'Professional', tone: 'professional', market: 'professional', note: PRO_NOTE, items: pro });
  if (other.length) groups.push({ items: other });
  return groups;
}

function tileHTML(p, idx) {
    const pid       = p.id;
    const available = p.active === true &&
      p.availability !== 'coming_soon' &&
      p.availability !== 'out_of_stock' &&
      p.availability !== 'unavailable';
    const price      = Number(p.price) || 0;
    const priceLabel = price > 0 ? `R${price.toFixed(2)}` : 'Coming Soon';
    const unavailableClass = available ? '' : ' is-unavailable';

    let tileImgSrc = '';
    if (p.hero_segment === 'self_care' && Array.isArray(p.variants)) {
      const calmVariant = p.variants.find(v => /calm/i.test(v.name || v.label || v.value || ''));
      tileImgSrc = calmVariant?.image || '';
    } else if (p.hero_segment === 'professional' && Array.isArray(p.variants)) {
      const luxeVariant = p.variants.find(v => /luxe/i.test(v.name || v.label || v.value || ''));
      tileImgSrc = luxeVariant?.image || '';
    }
    if (!tileImgSrc) {
      const images = Array.isArray(p.image_urls) ? p.image_urls.filter(Boolean) : (p.image_url ? [p.image_url] : []);
      tileImgSrc = images.length ? images[0] : '';
    }

    const imgHTML = tileImgSrc
      ? `<img src="${esc(transformImage(tileImgSrc, 600))}" alt="${esc(p.name || '')}" loading="${idx < 4 ? 'eager' : 'lazy'}" width="600" height="400" />`
      : `<div class="tile-no-img"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>`;

    /* Only the availability badge. Unverified "hero" claims were removed. */
    let badge = '';
    if (!available) {
      badge = `<div class="tile-badge">Coming Soon</div>`;
    }

    const lowest = minPrice(p);
    const tilePriceLabel = lowest > 0
      ? `R${lowest.toFixed(2)}`
      : 'Coming Soon';
    const name = esc(p.name || 'Product');
    const perks = kitPerks(p);
    const kitBadge = RITUAL_KITS[pid] ? '<div class="tile-badge tile-badge--kit">Bundle &amp; Save</div>' : '';
    const perksHTML = perks.length ? `<div class="tile-perks">${perks.map(esc).join(' &middot; ')}</div>` : '';

    return `
<button class="product-tile${unavailableClass}" data-pid="${esc(pid)}" aria-label="View ${name}" style="--i:${idx}">
  <div class="tile-img-wrap">
    ${badge}
    ${kitBadge}
    ${imgHTML}
  </div>
  <div class="tile-info">
    <div class="tile-name">${name}</div>
    <div class="tile-price">${tilePriceLabel}</div>
    ${perksHTML}
    <span class="tile-cta">View product</span>
  </div>
</button>`;
}

/* Compatibility shims */
function selectVariant(btn, pid) {
  btn.closest('.pill-group')?.querySelectorAll('.v-pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
}
function selectSize(btn, pid) {
  btn.closest('.pill-group')?.querySelectorAll('.s-pill').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
}
function updateCardPrice(pid, cardEl) {}

/* —— Sanitise cart against live product data ————————————————— */

function sanitiseCart(liveProducts) {
  const before = cart.length;
  cart = cart.filter(item =>
    liveProducts.some(p => String(p.id) === String(item.productId))
  );
  if (cart.length !== before) {
    saveCart(cart);
    updateBadges();
  }
}

/* —— Product fetch ——————————————————————————————————————————— */

async function prefetchProducts() {
  try {
    const resp = await fetch(
      `${SUPABASE_URL}/functions/v1/get-products`,
      { headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` }, cache: 'no-store' }
    );
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    window._allProducts = Array.isArray(data) ? data : [];
  } catch(err) {
    console.warn('prefetchProducts error:', err);
  }
}

async function fetchProducts() {
  renderSkeletons(6);
  try {
    const resp = await fetch(
      `${SUPABASE_URL}/functions/v1/get-products`,
      { headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}` }, cache: 'no-store' }
    );
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    const all = Array.isArray(data) ? data : [];
    window._allProducts = all;
   sanitiseCart(all);
    renderCartDrawer();
    const segment = getSegment();
    filterAndRender(segment);
  } catch(err) {
    console.error('fetchProducts error:', err);
    const grid = document.getElementById('productGrid');
    if (grid) grid.innerHTML = `
      <div class="shop-error">
        <p>Unable to load products. Please check your connection and try again.</p>
        <button class="btn btn-secondary" onclick="fetchProducts()">Retry</button>
      </div>`;
  }
}

/* —— Segment selector loader ————————————————————————————————— */

async function loadSegmentSelector() {
  try {
    const res  = await fetch('segment-selector.html');
    const html = await res.text();
    const mount = document.getElementById('segmentSelectorMount');
    if (mount) mount.innerHTML = html;
  } catch(e) {
    console.warn('Segment selector failed to load:', e);
  }
}

/* —— Init ———————————————————————————————————————————————————— */

document.addEventListener('DOMContentLoaded', async function() {
  if (window.PBFreeDelivery) PBFreeDelivery.onReady(() => { if (cart.length) renderCartDrawer(); });
  /* Re-persist cart immediately — guards against sessionStorage being wiped
     when a returning user navigates back after an incomplete checkout.
     localStorage still holds the cart; this restores sessionStorage so
     goToCheckout() hands checkout.html a live copy in both stores. */
  if (cart.length) saveCart(cart);

  /* Products are shown on first load. A ?segment= link (from the homepage)
     wins over the saved filter; otherwise the saved filter is restored. */
  const params = new URLSearchParams(location.search);
  const linkedSegment = ['self_care', 'professional', 'gift_cards'].includes(params.get('segment')) ? params.get('segment') : null;
  if (linkedSegment && linkedSegment !== 'gift_cards') localStorage.setItem(SEGMENT_KEY, linkedSegment);
  const saved = linkedSegment === 'gift_cards' ? 'gift_cards' : getSegment();
  updateShopHero(saved);
  _setToggleState(saved);
  const linkedProduct = params.get('product');

  document.getElementById('shopFilter')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-segment-btn]');
    if (!btn) return;
    selectSegment(btn.dataset.segmentBtn === 'all' ? null : btn.dataset.segmentBtn);
  });

  /* One delegated listener for all tiles, instead of inline onclick. */
  document.getElementById('productGrid')?.addEventListener('click', e => {
    const tile = e.target.closest('.product-tile');
    if (tile) openProductDetail(tile.dataset.pid);
  });

  updateBadges();
  if (cart.length) showStickyBar();
  if (params.get('cart') === 'open') {
    openCart();
    params.delete('cart');
    const rest = params.toString();
    window.history.replaceState({}, '', 'shop.html' + (rest ? '?' + rest : ''));
  }
  if (new URLSearchParams(location.search).get('payment') === 'cancelled') {
    document.getElementById('cancelBanner')?.classList.add('show');
    window.history.replaceState({}, '', 'shop.html');
  }

  fetchProducts().then(() => {
    /* ?product=ID opens that product's detail panel (homepage product cards). */
    if (linkedProduct && findProduct(linkedProduct)) {
      openProductDetail(linkedProduct);
      // &variant= (from the Google product feed) selects that scent or type in the panel.
      const linkedVariant = params.get('variant');
      if (linkedVariant) {
        const col = [...document.querySelectorAll('#pdpPanel .pdp-thumb-col')].find(c => c.dataset.variant === linkedVariant);
        if (col && typeof pdpSelectThumbCol === 'function') pdpSelectThumbCol(col, linkedProduct);
      }
    }
  });
});
