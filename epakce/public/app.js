/* ============================================================================
   Epakçe v2.0 — İstemci Uygulaması
   Canlı SQLite REST API entegrasyonu + Sağ alt Yerel Yapay Zeka Asistanı
   ============================================================================ */

(function () {
  'use strict';

  const API = '/api/v1';
  const THEME_KEY = 'epakce_theme_v2';

  const state = {
    view: 'discover',
    category: 'all',
    sort: 'popular',
    search: '',
    categories: [],
    products: [],
    coupons: [],
    alerts: [],
    calcGame: 'val',
    calcAmount: 2500,
    calcResult: null,
    aiOpen: false,
    aiStarted: false,
    aiBusy: false,
    theme: localStorage.getItem(THEME_KEY) || 'light'
  };

  function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function fmtTL(val) {
    return Number(val || 0).toLocaleString('tr-TR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }) + ' TL';
  }

  function formatAiText(raw) {
    const safe = esc(raw);
    return safe
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }

  let toastTimer;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', state.theme === 'dark' ? '#0b1220' : '#0A58CA');
    const btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.innerHTML = state.theme === 'dark'
        ? '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
        : '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
    }
  }

  async function apiGet(path) {
    const res = await fetch(`${API}${path}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function apiSend(path, method, body) {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
    return data;
  }

  /* =============== VERİ YÜKLEME =============== */
  async function loadInitialData() {
    try {
      const [catRes, prodRes, coupRes, alertRes] = await Promise.all([
        apiGet('/categories'),
        apiGet('/products?per_page=50'),
        apiGet('/coupons'),
        apiGet('/alerts')
      ]);
      state.categories = catRes.data || [];
      state.products = prodRes.data || [];
      state.coupons = coupRes.data || [];
      state.alerts = alertRes.data || [];
      render();
    } catch (err) {
      document.getElementById('mainContent').innerHTML =
        `<div class="empty-state"><h3>Sunucuya bağlanılamadı</h3><p>${esc(err.message)}</p></div>`;
    }
  }

  async function refreshAlerts() {
    const res = await apiGet('/alerts');
    state.alerts = res.data || [];
  }

  async function runCalculation() {
    const res = await apiGet(`/calculator?game=${encodeURIComponent(state.calcGame)}&needed_amount=${encodeURIComponent(state.calcAmount || 0)}`);
    state.calcResult = res;
  }

  /* =============== NAVİGASYON =============== */
  function setView(view) {
    state.view = view;
    document.querySelectorAll('[data-view]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-view') === view);
    });
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* =============== SVG FİYAT GEÇMİŞİ GRAFİĞİ =============== */
  function renderPriceHistorySvg(history) {
    if (!history || history.length < 2) {
      return '<p class="section-sub">Bu ürün için yeterli fiyat geçmişi yok.</p>';
    }
    const vals = history.map((h) => Number(h.price));
    const min = Math.min(...vals) * 0.96;
    const max = Math.max(...vals) * 1.03;
    const span = Math.max(1, max - min);
    const w = 520, h = 155, padL = 48, padR = 16, padT = 16, padB = 28;
    const cw = w - padL - padR, ch = h - padT - padB;
    const stepX = cw / (history.length - 1);

    const pts = history.map((pt, i) => ({
      x: padL + i * stepX,
      y: padT + ch - ((Number(pt.price) - min) / span) * ch,
      month: pt.month,
      price: Number(pt.price)
    }));

    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const area = `${line} L ${pts[pts.length - 1].x.toFixed(1)} ${padT + ch} L ${pts[0].x.toFixed(1)} ${padT + ch} Z`;

    return `
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="6 aylık fiyat değişim grafiği">
        <defs>
          <linearGradient id="epGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--primary)" stop-opacity="0.3"/>
            <stop offset="100%" stop-color="var(--primary)" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        ${[0, 0.5, 1].map((t) => {
          const y = padT + ch * (1 - t);
          const v = Math.round(min + span * t);
          return `<line x1="${padL}" y1="${y}" x2="${padL + cw}" y2="${y}" stroke="var(--border)" stroke-width="1"/>
                  <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="var(--text-muted)">${v} ₺</text>`;
        }).join('')}
        <path d="${area}" fill="url(#epGrad)"/>
        <path d="${line}" fill="none" stroke="var(--primary)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        ${pts.map((p) => `
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="var(--surface)" stroke="var(--primary)" stroke-width="2.4">
            <title>${esc(p.month)}: ${fmtTL(p.price)}</title>
          </circle>
          <text x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${esc(p.month)}</text>
        `).join('')}
      </svg>
    `;
  }

  /* =============== ÜRÜN FİLTRELEME =============== */
  function getFilteredProducts() {
    const q = state.search.trim().toLocaleLowerCase('tr-TR');
    let list = state.products.filter((p) => {
      if (state.category !== 'all' && p.game.id !== state.category) return false;
      if (q) {
        const hay = `${p.title} ${p.game.name} ${p.description} ${(p.tags || []).join(' ')}`.toLocaleLowerCase('tr-TR');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (state.sort === 'cheapest') {
      list = [...list].sort((a, b) => a.pricing.lowest_price - b.pricing.lowest_price);
    } else if (state.sort === 'discount') {
      list = [...list].sort((a, b) => b.pricing.discount_percentage - a.pricing.discount_percentage);
    } else {
      list = [...list].sort((a, b) => b.seller_info.review_count - a.seller_info.review_count);
    }
    return list;
  }

  /* =============== SAYFA GÖRÜNÜMLERİ =============== */
  function renderDiscover(main) {
    const list = getFilteredProducts();
    main.innerHTML = `
      <section class="hero">
        <div>
          <span class="hero-badge">⚡ v2.0 • Yerel Yapay Zeka &amp; Canlı SQLite</span>
          <h1>En Ucuz E-Pin Fiyatlarını Anında Karşılaştır</h1>
          <p>ByNoGame, Oyunfor, Kopazar, Klasgame ve Trendyol'daki <strong>${state.products.length} dijital oyun paketini</strong> tek ekranda kıyasla. Sağ alttaki <strong>Epakçe Asistan</strong>'a bütçeni yaz, sana en karlı paketi anında önersin.</p>
          <div class="hero-ctas">
            <button type="button" class="btn-hero-primary" id="heroAskAiBtn">✨ Asistana Sor</button>
            <button type="button" class="btn-hero-ghost" id="heroVideoBtn">▶ Tanıtım Videosu</button>
            <button type="button" class="btn-hero-ghost" id="heroCalcBtn">🧮 Birim Hesapla</button>
          </div>
        </div>
        <div class="hero-stats">
          <div class="hero-stat-card"><strong>${state.products.length}</strong><span>Aktif Epin Paketi</span></div>
          <div class="hero-stat-card"><strong>5</strong><span>Yetkili Satıcı</span></div>
          <div class="hero-stat-card"><strong>${state.coupons.length}</strong><span>Güncel Kupon Kodu</span></div>
          <div class="hero-stat-card"><strong>Yerel AI</strong><span>Anlık Akıllı Asistan</span></div>
        </div>
      </section>

      <div class="cat-strip" role="tablist" aria-label="Oyun kategorileri">
        ${state.categories.map((c) => `
          <button type="button" class="cat-chip ${state.category === c.id ? 'active' : ''}" data-cat="${esc(c.id)}">
            <span aria-hidden="true">${esc(c.icon)}</span>
            <span>${esc(c.name)}</span>
            <span class="cat-count">${esc(c.item_count)}</span>
          </button>
        `).join('')}
      </div>

      <div class="section-head">
        <div>
          <h2>${state.search ? `"${esc(state.search)}" için sonuçlar` : 'Canlı Fiyat Karşılaştırma'}</h2>
          <p class="section-sub">${list.length} ürün listeleniyor • Karta dokunarak tüm satıcıları ve 6 aylık grafiği aç</p>
        </div>
        <select class="sort-select" id="sortSelect" aria-label="Sıralama">
          <option value="popular" ${state.sort === 'popular' ? 'selected' : ''}>En Popüler</option>
          <option value="cheapest" ${state.sort === 'cheapest' ? 'selected' : ''}>En Ucuz Fiyat</option>
          <option value="discount" ${state.sort === 'discount' ? 'selected' : ''}>En Yüksek İndirim</option>
        </select>
      </div>

      ${list.length === 0
        ? `<div class="empty-state"><h3>Aramanıza uygun epin bulunamadı</h3><p>Farklı bir kelime deneyebilir veya sağ alttaki asistandan öneri isteyebilirsiniz.</p><button type="button" class="btn btn-primary" id="resetSearchBtn">Tüm Ürünleri Göster</button></div>`
        : `<div class="product-grid">
            ${list.map((p) => `
              <article class="prod-card" data-open-prod="${esc(p.id)}" tabindex="0" role="button" aria-label="${esc(p.title)} detaylarını aç">
                <div class="prod-top">
                  <span class="game-tag">${esc(p.game.name)}</span>
                  ${p.pricing.discount_percentage > 0 ? `<span class="drop-badge">-%${esc(p.pricing.discount_percentage)}</span>` : ''}
                </div>
                <h3 class="prod-title">${esc(p.title)}</h3>
                <div class="prod-unit">${esc(p.pricing.unit_price || '')}</div>
                <div class="prod-meta">
                  <span>⭐ ${esc(p.seller_info.rating)} (${Number(p.seller_info.review_count).toLocaleString('tr-TR')})</span>
                  <span>${esc(p.seller_info.vendor_count)} satıcı</span>
                </div>
                <div class="prod-price-box">
                  <div>
                    ${p.pricing.original_price > p.pricing.lowest_price ? `<span class="orig-price">${fmtTL(p.pricing.original_price)}</span>` : ''}
                    <span class="low-price">${fmtTL(p.pricing.lowest_price)}</span>
                  </div>
                  <span class="btn-compare">Karşılaştır</span>
                </div>
              </article>
            `).join('')}
          </div>`
      }
    `;

    main.querySelector('#heroAskAiBtn').onclick = () => toggleAiPanel(true);
    main.querySelector('#heroVideoBtn').onclick = () => setView('video');
    main.querySelector('#heroCalcBtn').onclick = () => setView('calculator');
    main.querySelector('#sortSelect').onchange = (e) => { state.sort = e.target.value; renderDiscover(main); };
    const resetBtn = main.querySelector('#resetSearchBtn');
    if (resetBtn) {
      resetBtn.onclick = () => {
        state.search = '';
        state.category = 'all';
        document.getElementById('globalSearch').value = '';
        document.getElementById('searchClearBtn').hidden = true;
        renderDiscover(main);
      };
    }
    main.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.onclick = () => { state.category = btn.getAttribute('data-cat'); renderDiscover(main); };
    });
    main.querySelectorAll('[data-open-prod]').forEach((card) => {
      card.onclick = () => openProductModal(card.getAttribute('data-open-prod'));
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProductModal(card.getAttribute('data-open-prod')); }
      };
    });
  }

  function renderCoupons(main) {
    main.innerHTML = `
      <div class="section-head">
        <div>
          <h2>Aktif İndirim Kuponları</h2>
          <p class="section-sub">Yetkili epin mağazalarında geçerli güncel kampanya ve bonus kodları</p>
        </div>
      </div>
      <div class="coupon-grid">
        ${state.coupons.map((c) => `
          <article class="coupon-card">
            <div class="coupon-head">
              <span class="coupon-store">${esc(c.store_name)}</span>
              <span class="section-sub">Son: ${esc(c.expires_at)}</span>
            </div>
            <h3 style="margin:0;font-size:1.1rem;">${esc(c.discount_title)}</h3>
            <p class="section-sub" style="margin:0;">${esc(c.details)} • <strong>${esc(c.min_spend)}</strong></p>
            <div class="coupon-code-row">
              <span class="coupon-code">${esc(c.code)}</span>
              <button type="button" class="btn btn-primary btn-sm" data-copy="${esc(c.code)}">Kopyala</button>
            </div>
          </article>
        `).join('')}
      </div>
    `;
    main.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.onclick = () => copyCode(btn.getAttribute('data-copy'));
    });
  }

  async function renderCalculator(main) {
    if (!state.calcResult) {
      await runCalculation();
    }
    const r = state.calcResult;
    const best = r.best_value_pack;
    main.innerHTML = `
      <div class="section-head">
        <div>
          <h2>Birim Maliyet &amp; Tasarruf Hesaplayıcı</h2>
          <p class="section-sub">İhtiyacınız olan miktarı girin, küçük paket yerine en karlı pakette kaç TL kazandığınızı görün</p>
        </div>
      </div>
      <div class="calc-layout">
        <div class="card">
          <div class="form-field">
            <label for="calcGame">Oyun / Para Birimi</label>
            <select id="calcGame">
              <option value="val" ${state.calcGame === 'val' ? 'selected' : ''}>Valorant VP</option>
              <option value="pubg" ${state.calcGame === 'pubg' ? 'selected' : ''}>PUBG Mobile UC</option>
              <option value="lol" ${state.calcGame === 'lol' ? 'selected' : ''}>League of Legends RP</option>
              <option value="roblox" ${state.calcGame === 'roblox' ? 'selected' : ''}>Roblox Robux</option>
              <option value="fc25" ${state.calcGame === 'fc25' ? 'selected' : ''}>EA FC 25 Points</option>
            </select>
          </div>
          <div class="form-field">
            <label for="calcAmount">İhtiyaç Duyulan Miktar</label>
            <input id="calcAmount" type="number" min="0" step="50" value="${esc(state.calcAmount)}" placeholder="Örn: 2500">
          </div>
          <button type="button" class="btn btn-primary" id="calcSubmitBtn" style="width:100%;">Hesapla</button>
        </div>

        <div class="card">
          <div class="calc-result-banner">
            <div>En avantajlı paket: <strong>${esc(best.title)}</strong> (${fmtTL(best.price)} • birim: ${best.unit_price.toFixed(3)} TL)</div>
            ${r.savings_report ? `<div style="margin-top:6px;">${esc(r.savings_report.needed_amount)} birim için tahmini maliyet <strong>${fmtTL(r.savings_report.best_cost)}</strong> • Küçük pakete göre kazanç: <strong>${fmtTL(r.savings_report.savings_tl)}</strong></div>` : ''}
          </div>
          <div class="data-table-wrap">
            <table class="data-table">
              <thead><tr><th>Paket</th><th>Miktar</th><th>En Ucuz</th><th>Birim Maliyet</th></tr></thead>
              <tbody>
                ${r.packs.map((pk) => `
                  <tr class="${pk.title === best.title ? 'best-row' : ''}">
                    <td>${esc(pk.title)} ${pk.title === best.title ? '🏆' : ''}</td>
                    <td>${esc(pk.amount)}</td>
                    <td>${fmtTL(pk.price)}</td>
                    <td>${pk.unit_price.toFixed(3)} TL</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
    const run = async () => {
      state.calcGame = main.querySelector('#calcGame').value;
      state.calcAmount = Number(main.querySelector('#calcAmount').value) || 0;
      await runCalculation();
      renderCalculator(main);
    };
    main.querySelector('#calcGame').onchange = run;
    main.querySelector('#calcSubmitBtn').onclick = run;
  }

  function renderAlerts(main) {
    main.innerHTML = `
      <div class="section-head">
        <div>
          <h2>Fiyat Takip Alarmları</h2>
          <p class="section-sub">Hedef fiyat belirleyin; değişiklikler doğrudan Epakçe SQLite veritabanına kaydedilir</p>
        </div>
      </div>

      <div class="card" style="margin-bottom:16px;">
        <h3 style="margin:0 0 10px;font-size:1rem;">Yeni Alarm Oluştur</h3>
        <form id="newAlertForm" style="display:grid;grid-template-columns:1.5fr 1fr auto;gap:10px;align-items:end;">
          <div class="form-field" style="margin:0;">
            <label for="alertProdSel">Ürün</label>
            <select id="alertProdSel">
              ${state.products.map((p) => `<option value="${esc(p.id)}">${esc(p.title)} (${fmtTL(p.pricing.lowest_price)})</option>`).join('')}
            </select>
          </div>
          <div class="form-field" style="margin:0;">
            <label for="alertTargetInp">Hedef Fiyat (TL)</label>
            <input id="alertTargetInp" type="number" step="0.5" min="1" placeholder="Örn: 450" required>
          </div>
          <button type="submit" class="btn btn-primary">Alarm Kur</button>
        </form>
      </div>

      ${state.alerts.length === 0
        ? `<div class="empty-state"><h3>Henüz fiyat alarmınız yok</h3><p>Yukarıdaki formdan veya herhangi bir ürün detayından alarm kurabilirsiniz.</p></div>`
        : `<div class="alert-list">
            ${state.alerts.map((a) => `
              <div class="alert-item ${a.is_active ? '' : 'paused'}">
                <div>
                  <strong style="font-size:0.96rem;">${esc(a.product_title)}</strong>
                  <div class="section-sub">Güncel: ${fmtTL(a.current_price)} • Hedef: <strong>${fmtTL(a.target_price)}</strong> • ${esc(a.created_date || 'Bugün')}</div>
                </div>
                <div class="alert-actions">
                  <button type="button" class="btn btn-outline btn-sm" data-toggle-alert="${esc(a.id)}">${a.is_active ? 'Aktif ✓' : 'Pasif'}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-alert="${esc(a.id)}">Sil</button>
                </div>
              </div>
            `).join('')}
          </div>`
      }
    `;

    // Mobil için tek sütun uyum
    const form = main.querySelector('#newAlertForm');
    if (window.innerWidth <= 680) form.style.gridTemplateColumns = '1fr';

    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiSend('/alerts', 'POST', {
          product_id: main.querySelector('#alertProdSel').value,
          target_price: Number(main.querySelector('#alertTargetInp').value)
        });
        await refreshAlerts();
        renderAlerts(main);
        toast('Fiyat alarmı SQLite veritabanına kaydedildi!');
      } catch (err) {
        toast(err.message);
      }
    };
    main.querySelectorAll('[data-toggle-alert]').forEach((b) => {
      b.onclick = async () => {
        await apiSend(`/alerts/${encodeURIComponent(b.getAttribute('data-toggle-alert'))}/toggle`, 'PATCH');
        await refreshAlerts();
        renderAlerts(main);
      };
    });
    main.querySelectorAll('[data-del-alert]').forEach((b) => {
      b.onclick = async () => {
        await apiSend(`/alerts/${encodeURIComponent(b.getAttribute('data-del-alert'))}`, 'DELETE');
        await refreshAlerts();
        renderAlerts(main);
        toast('Alarm silindi.');
      };
    });
  }

  function renderVideo(main) {
    main.innerHTML = `
      <div class="section-head">
        <div>
          <h2>Epakçe Tanıtım Videosu (2:30 DK)</h2>
          <p class="section-sub">Bitmiş Epakçe platformu, 8 katmanlı REST API ve yerel yapay zeka asistanının tam tanıtımı</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-primary" href="/epakce-tanitim.mp4" download="epakce-tanitim.mp4">⬇ MP4 İndir</a>
          <a class="btn btn-outline" href="/epakce-web.zip" download>⬇ Web ZIP</a>
        </div>
      </div>

      <div class="video-stage">
        <video controls playsinline preload="metadata" src="/epakce-tanitim.mp4">
          Tarayıcınız video oynatmayı desteklemiyor.
        </video>
      </div>

      <div class="video-info-grid">
        <div class="card">
          <h3 style="margin:0 0 6px;">🎬 Süre: 2 Dakika 30 Saniye</h3>
          <p class="section-sub" style="margin:0;">1080×720 HD, akıcı sahne geçişleri ve özgün arka plan müziği ile hocanın istediği 2-3 dakika aralığında.</p>
        </div>
        <div class="card">
          <h3 style="margin:0 0 6px;">🤖 Yerel Yapay Zeka Vurgusu</h3>
          <p class="section-sub" style="margin:0;">Sağ alttaki asistanın bütçe önerisi, kupon arama ve canlı SQLite satıcı kıyası sahne sahne anlatılıyor.</p>
        </div>
        <div class="card">
          <h3 style="margin:0 0 6px;">📦 Teslime Hazır Dosyalar</h3>
          <p class="section-sub" style="margin:0;">Videoyu indirip doğrudan gönderebilir, istersen <a href="/epakce-backend.zip" download>Backend ZIP</a> paketini de paylaşabilirsin.</p>
        </div>
      </div>
    `;
  }

  function render() {
    const main = document.getElementById('mainContent');
    switch (state.view) {
      case 'coupons': renderCoupons(main); break;
      case 'calculator': renderCalculator(main); break;
      case 'alerts': renderAlerts(main); break;
      case 'video': renderVideo(main); break;
      default: renderDiscover(main);
    }
  }

  /* =============== ÜRÜN DETAY MODALI =============== */
  async function openProductModal(productId) {
    const backdrop = document.getElementById('productModalBackdrop');
    const content = document.getElementById('productModalContent');
    content.innerHTML = `<div class="modal-head"><h2 id="productModalTitle">Yükleniyor...</h2><button class="icon-btn" id="closeModalBtn" aria-label="Kapat">✕</button></div><div class="modal-body"><p class="section-sub">Satıcı teklifleri getiriliyor...</p></div>`;
    backdrop.classList.add('open');
    content.querySelector('#closeModalBtn').onclick = () => backdrop.classList.remove('open');

    try {
      const res = await apiGet(`/products/${encodeURIComponent(productId)}`);
      const p = res.data;
      const defaultTarget = Math.max(1, Math.round(p.pricing.lowest_price * 0.94));
      content.innerHTML = `
        <div class="modal-head">
          <div>
            <h2 id="productModalTitle">${esc(p.title)}</h2>
            <p class="section-sub" style="margin:2px 0 0;">${esc(p.game.name)} • ${esc(p.pricing.unit_price || '')} • ⭐ ${esc(p.seller_info.rating)}</p>
          </div>
          <button class="icon-btn" id="closeModalBtn" aria-label="Kapat">✕</button>
        </div>
        <div class="modal-body">
          <p style="margin:0;font-size:0.9rem;color:var(--text-muted);">${esc(p.description || '')}</p>

          <div class="chart-box">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong style="font-size:0.86rem;">6 Aylık Fiyat Geçmişi</strong>
              <span class="drop-badge">En Düşük: ${fmtTL(p.pricing.lowest_price)}</span>
            </div>
            ${renderPriceHistorySvg(p.price_history)}
          </div>

          <div>
            <h3 style="margin:0 0 8px;font-size:0.96rem;">Satıcı Teklifleri (${p.vendors.length})</h3>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${p.vendors.map((v, idx) => `
                <div class="vendor-row ${idx === 0 ? 'cheapest' : ''}">
                  <div>
                    <strong>${esc(v.name)} ${idx === 0 ? '• En Ucuz 🏆' : ''}</strong>
                    <div class="section-sub">⭐ ${esc(v.rating)}/10 • ${esc(v.delivery || 'Anında')} ${v.perk ? `• ${esc(v.perk)}` : ''}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;">
                    <span class="vendor-price">${fmtTL(v.price)}</span>
                    <a class="btn btn-primary btn-sm" href="${esc(v.store_url)}" target="_blank" rel="noopener">Mağazaya Git ↗</a>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <form id="modalAlertForm" class="card" style="padding:12px 14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
            <strong style="font-size:0.88rem;">🔔 Hedef Fiyat Alarmı</strong>
            <div style="display:flex;gap:8px;align-items:center;">
              <input id="modalAlertPrice" type="number" step="0.5" min="1" value="${defaultTarget}" style="width:110px;padding:8px 10px;border-radius:9px;border:1.5px solid var(--border);background:var(--surface-soft);" required>
              <button type="submit" class="btn btn-gold btn-sm">Alarm Kur</button>
            </div>
          </form>
        </div>
      `;
      content.querySelector('#closeModalBtn').onclick = () => backdrop.classList.remove('open');
      content.querySelector('#modalAlertForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await apiSend('/alerts', 'POST', {
            product_id: p.id,
            target_price: Number(content.querySelector('#modalAlertPrice').value)
          });
          await refreshAlerts();
          toast(`${p.title} için fiyat alarmı kuruldu!`);
        } catch (err) {
          toast(err.message);
        }
      };
    } catch (err) {
      content.querySelector('.modal-body').innerHTML = `<p class="section-sub">Ürün yüklenemedi: ${esc(err.message)}</p>`;
    }
  }

  function copyCode(code) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(code).then(() => toast(`${code} kopyalandı!`)).catch(() => toast(code));
    } else {
      toast(`Kupon kodu: ${code}`);
    }
  }

  /* =============== YEREL YAPAY ZEKA ASİSTANI =============== */
  function toggleAiPanel(forceOpen) {
    const panel = document.getElementById('aiPanel');
    const fab = document.getElementById('aiFab');
    const teaser = document.getElementById('aiTeaser');
    state.aiOpen = typeof forceOpen === 'boolean' ? forceOpen : !state.aiOpen;
    panel.hidden = !state.aiOpen;
    fab.setAttribute('aria-expanded', String(state.aiOpen));
    if (state.aiOpen) {
      teaser.hidden = true;
      if (!state.aiStarted) {
        state.aiStarted = true;
        appendAiMessage('bot', 'Merhaba! Ben **Epakçe Asistan**, %100 yerel çalışan akıllı fiyat rehberinizim. Canlı SQLite veritabanından en ucuz satıcıları, kuponları ve bütçenize uygun epin paketlerini anında bulabilirim.\n\n**Nasıl yardımcı olabilirim?**', [], {
          latency_ms: 0
        });
        renderAiSuggestions([
          'En ucuz Valorant VP hangisi?',
          '300 TL bütçem var ne önerirsin?',
          'Aktif kupon kodları neler?',
          'ByNoGame mi Oyunfor mu ucuz?'
        ]);
      }
      setTimeout(() => document.getElementById('aiInput').focus(), 100);
    }
  }

  function appendAiMessage(role, text, cards = [], meta = null) {
    const box = document.getElementById('aiMessages');
    const wrap = document.createElement('div');
    wrap.className = `ai-msg ${role}`;
    wrap.innerHTML = formatAiText(text);

    if (cards && cards.length > 0) {
      const cardsDiv = document.createElement('div');
      cardsDiv.className = 'ai-cards';
      cards.forEach((c) => {
        if (c.type === 'product') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-mini-card';
          btn.innerHTML = `
            <div>
              <div class="ai-mini-title">${esc(c.title)}</div>
              <div class="ai-mini-sub">${esc(c.vendor_name)} • ${esc(c.delivery_speed)}</div>
            </div>
            <div class="ai-mini-price">${fmtTL(c.lowest_price)}</div>
          `;
          btn.onclick = () => openProductModal(c.id);
          cardsDiv.appendChild(btn);
        } else if (c.type === 'coupon') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-mini-card';
          btn.innerHTML = `
            <div>
              <div class="ai-mini-title">🎟 ${esc(c.code)} — ${esc(c.store_name)}</div>
              <div class="ai-mini-sub">${esc(c.discount_title)} • ${esc(c.min_spend)}</div>
            </div>
            <div class="ai-mini-price" style="color:var(--primary);">Kopyala</div>
          `;
          btn.onclick = () => copyCode(c.code);
          cardsDiv.appendChild(btn);
        } else if (c.type === 'alert') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-mini-card';
          btn.innerHTML = `
            <div>
              <div class="ai-mini-title">🔔 ${esc(c.title)}</div>
              <div class="ai-mini-sub">Güncel: ${fmtTL(c.current_price)}</div>
            </div>
            <div class="ai-mini-price" style="color:var(--accent-gold);">Hedef: ${fmtTL(c.target_price)}</div>
          `;
          btn.onclick = () => openProductModal(c.product_id);
          cardsDiv.appendChild(btn);
        }
      });
      wrap.appendChild(cardsDiv);
    }

    if (role === 'bot' && meta && typeof meta.latency_ms === 'number') {
      const m = document.createElement('div');
      m.className = 'ai-msg-meta';
      m.textContent = meta.latency_ms > 0
        ? `⚡ Yerel AI • ${meta.latency_ms} ms`
        : '⚡ Yerel AI • Harici API gerektirmez';
      wrap.appendChild(m);
    }

    box.appendChild(wrap);
    box.scrollTop = box.scrollHeight;
  }

  function renderAiSuggestions(list) {
    const el = document.getElementById('aiSuggestions');
    el.innerHTML = '';
    (list || []).forEach((q) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-chip';
      btn.textContent = q;
      btn.onclick = () => sendAiMessage(q);
      el.appendChild(btn);
    });
  }

  async function sendAiMessage(text) {
    const msg = text.trim();
    if (!msg || state.aiBusy) return;
    if (msg === 'Birim hesaplayıcıyı aç') {
      toggleAiPanel(false);
      setView('calculator');
      return;
    }

    const input = document.getElementById('aiInput');
    input.value = '';
    state.aiBusy = true;
    appendAiMessage('user', msg);

    const box = document.getElementById('aiMessages');
    const typing = document.createElement('div');
    typing.className = 'ai-msg bot';
    typing.innerHTML = '<div class="ai-typing"><span></span><span></span><span></span></div>';
    box.appendChild(typing);
    box.scrollTop = box.scrollHeight;

    try {
      const data = await apiSend('/assistant/chat', 'POST', { message: msg });
      typing.remove();
      appendAiMessage('bot', data.reply, data.cards || [], data.meta || null);
      if (Array.isArray(data.suggestions)) renderAiSuggestions(data.suggestions);
    } catch (err) {
      typing.remove();
      appendAiMessage('bot', `Şu an yanıt veremedim: ${err.message}`);
    } finally {
      state.aiBusy = false;
    }
  }

  /* =============== BAĞLANTILAR =============== */
  applyTheme();

  document.getElementById('themeToggleBtn').onclick = () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, state.theme);
    applyTheme();
  };

  document.getElementById('brandHome').onclick = (e) => {
    e.preventDefault();
    setView('discover');
  };

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.onclick = () => setView(btn.getAttribute('data-view'));
  });

  const searchInput = document.getElementById('globalSearch');
  const searchClearBtn = document.getElementById('searchClearBtn');
  searchInput.oninput = () => {
    state.search = searchInput.value;
    searchClearBtn.hidden = !state.search;
    if (state.view !== 'discover') setView('discover');
    else renderDiscover(document.getElementById('mainContent'));
  };
  searchClearBtn.onclick = () => {
    searchInput.value = '';
    state.search = '';
    searchClearBtn.hidden = true;
    renderDiscover(document.getElementById('mainContent'));
  };

  document.getElementById('productModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'productModalBackdrop') e.target.classList.remove('open');
  });

  document.getElementById('aiFab').onclick = () => toggleAiPanel();
  document.getElementById('aiTeaser').onclick = (e) => {
    if (e.target.id === 'aiTeaserClose') return;
    toggleAiPanel(true);
  };
  document.getElementById('aiTeaserClose').onclick = (e) => {
    e.stopPropagation();
    document.getElementById('aiTeaser').hidden = true;
  };
  document.getElementById('aiCloseBtn').onclick = () => toggleAiPanel(false);
  document.getElementById('aiResetBtn').onclick = () => {
    document.getElementById('aiMessages').innerHTML = '';
    state.aiStarted = false;
    toggleAiPanel(true);
  };
  document.getElementById('aiForm').onsubmit = (e) => {
    e.preventDefault();
    sendAiMessage(document.getElementById('aiInput').value);
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.getElementById('productModalBackdrop').classList.remove('open');
      if (state.aiOpen) toggleAiPanel(false);
    }
  });

  loadInitialData();
})();
