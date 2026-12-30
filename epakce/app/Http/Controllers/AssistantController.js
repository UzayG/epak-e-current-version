// ============================================================================
// Epakçe Yerel Yapay Zeka Asistanı — AssistantController
// %100 sunucu içi (yerel) doğal dil işleme + SQLite canlı veri motoru
// Harici API anahtarı gerektirmez; ürün, satıcı, kupon, alarm ve birim
// maliyet verilerini doğrudan Epakçe veritabanından analiz ederek yanıt üretir.
// ============================================================================

const db = require('../../Models/Database');
const EpinPriceService = require('../Services/EpinPriceService');

function normalizeTr(text) {
  return String(text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatTL(val) {
  return Number(val || 0).toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) + ' TL';
}

function detectGame(norm) {
  if (/\b(val|valorant|vp)\b/.test(norm)) return { id: 'val', label: 'Valorant VP', unit: 'VP' };
  if (/\b(pubg|uc|battleground)\b/.test(norm)) return { id: 'pubg', label: 'PUBG Mobile UC', unit: 'UC' };
  if (/\b(lol|league|legends|rp|riot points)\b/.test(norm)) return { id: 'lol', label: 'League of Legends RP', unit: 'RP' };
  if (/\b(steam|cuzdan|wallet|bakiye)\b/.test(norm)) return { id: 'steam', label: 'Steam Cüzdan', unit: 'TL' };
  if (/\b(roblox|robux|rbx)\b/.test(norm)) return { id: 'roblox', label: 'Roblox Robux', unit: 'Robux' };
  if (/\b(fc|fc25|fifa|ea sports|points)\b/.test(norm)) return { id: 'fc25', label: 'EA FC 25 Points', unit: 'Point' };
  if (/\b(knight|ko|npoint|npoints|cash|nttgame)\b/.test(norm)) return { id: 'knight', label: 'Knight Online', unit: 'NPoint' };
  return null;
}

function extractNumbers(norm) {
  const matches = norm.match(/\d+(?:[.,]\d+)?/g) || [];
  return matches.map((m) => Number(m.replace(',', '.'))).filter((n) => Number.isFinite(n) && n > 0);
}

function getBestVendor(productId) {
  return db.prepare('SELECT * FROM vendor_offers WHERE product_id = ? ORDER BY price ASC LIMIT 1').get(productId);
}

function toProductCard(p) {
  const best = getBestVendor(p.id);
  return {
    type: 'product',
    id: p.id,
    game_id: p.game_id,
    game_name: p.game_name,
    title: p.title,
    lowest_price: Number(p.lowest_price),
    original_price: Number(p.original_price),
    drop_percentage: Number(p.drop_percentage || 0),
    unit_price_text: p.unit_price_text,
    vendor_name: best ? best.vendor_name : 'Yetkili Satıcı',
    delivery_speed: best ? best.delivery_speed : 'Anında Teslimat',
    rating: Number(p.rating || 5)
  };
}

class AssistantController {
  static info(req, res) {
    const productCount = db.prepare('SELECT COUNT(*) as c FROM products').get().c;
    const vendorCount = db.prepare('SELECT COUNT(*) as c FROM vendor_offers').get().c;
    const couponCount = db.prepare('SELECT COUNT(*) as c FROM coupons').get().c;
    return res.status(200).json({
      engine: 'Epakçe Yerel Yapay Zeka v2.0',
      mode: 'local-nlp-sqlite',
      requires_external_api: false,
      indexed: {
        products: productCount,
        vendor_offers: vendorCount,
        coupons: couponCount
      },
      capabilities: [
        'En ucuz satıcı ve canlı fiyat karşılaştırma',
        'Bütçeye göre akıllı paket önerisi',
        'Birim maliyet (VP/RP/UC/Robux) tasarruf hesabı',
        'Aktif indirim kuponu ve fırsat taraması',
        'Fiyat alarmı sorgulama',
        'Mağaza karşılaştırması (ByNoGame / Oyunfor / Kopazar / Klasgame)'
      ]
    });
  }

  static chat(req, res) {
    const rawMsg = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!rawMsg) {
      return res.status(400).json({
        message: 'Lütfen bir soru veya ürün adı yazın.'
      });
    }
    if (rawMsg.length > 400) {
      return res.status(400).json({
        message: 'Mesaj en fazla 400 karakter olabilir.'
      });
    }

    const norm = normalizeTr(rawMsg);
    const game = detectGame(norm);
    const nums = extractNumbers(norm);
    const started = Date.now();

    const defaultChips = [
      'En ucuz Valorant VP hangisi?',
      '300 TL bütçem var ne önerirsin?',
      'Aktif kupon kodları neler?',
      'En karlı LoL RP paketi?',
      'ByNoGame mi Oyunfor mu ucuz?'
    ];

    // 1. Selamlama / Yardım
    if (/^(merhaba|selam|slm|hey|hi|gunaydin|iyi gunler|iyi aksamlar|nasilsin|yardim|neler yapabilirsin|sen kimsin|ne ise yararsin)\b/.test(norm) && !game && nums.length === 0) {
      const totalProds = db.prepare('SELECT COUNT(*) as c FROM products').get().c;
      return res.status(200).json({
        reply: `Merhaba! Ben **Epakçe Asistan**, tamamen yerel çalışan akıllı fiyat rehberinizim. Şu an veritabanındaki **${totalProds} epin paketini**, tüm satıcı tekliflerini ve güncel kuponları anlık analiz edebiliyorum.\n\nNasıl yardımcı olabilirim?`,
        intent: 'greeting',
        cards: [],
        suggestions: defaultChips,
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 2. Kupon / İndirim Kodu
    if (/(kupon|indirim kodu|promosyon|kampanya kodu|bonus kodu|kod var mi|firsat kodu)/.test(norm)) {
      const coupons = db.prepare('SELECT * FROM coupons ORDER BY id ASC').all();
      return res.status(200).json({
        reply: `Şu an aktif **${coupons.length} indirim kuponu** buldum. Koda dokunarak kopyalayabilir ve ödeme adımında kullanabilirsiniz:`,
        intent: 'coupons',
        cards: coupons.map((c) => ({
          type: 'coupon',
          code: c.code,
          store_name: c.store_name,
          discount_title: c.discount_title,
          details: c.details,
          min_spend: c.min_spend,
          expires_at: c.expires_at
        })),
        suggestions: [
          'Günün en çok düşen fırsatları',
          'En ucuz PUBG Mobile UC',
          'Fiyat alarmlarım neler?'
        ],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 3. Fiyat Alarmları sorgusu
    if (/(alarm|bildirim|takip list|fiyat dusunce|hedef fiyat)/.test(norm)) {
      const alerts = db.prepare('SELECT * FROM price_alerts WHERE is_active = 1 ORDER BY id DESC').all();
      if (alerts.length === 0) {
        return res.status(200).json({
          reply: 'Şu an aktif fiyat alarmınız bulunmuyor. Herhangi bir ürün detayına tıklayıp hedef fiyat belirleyerek alarm kurabilirsiniz.',
          intent: 'alerts',
          cards: [],
          suggestions: ['Valorant 2850 VP fiyatı', 'En ucuz PUBG Mobile UC', 'Fiyatı düşen ürünler'],
          meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
        });
      }
      const listText = alerts
        .slice(0, 5)
        .map((a) => `• **${a.product_title}** — Güncel: ${formatTL(a.current_price)} | Hedef: **${formatTL(a.target_price)}**`)
        .join('\n');
      return res.status(200).json({
        reply: `Aktif **${alerts.length} fiyat alarmınız** takip ediliyor:\n${listText}\n\nYeni alarm kurmak için üst menüdeki **Fiyat Alarmları** sekmesini veya ürün kartlarını kullanabilirsiniz.`,
        intent: 'alerts',
        cards: alerts.slice(0, 4).map((a) => ({
          type: 'alert',
          id: a.id,
          product_id: a.product_id,
          title: a.product_title,
          current_price: Number(a.current_price),
          target_price: Number(a.target_price)
        })),
        suggestions: ['En çok indirime girenler', 'Aktif kupon kodları neler?'],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 4. Mağaza / Satıcı Karşılaştırması
    if (/(bynogame|oyunfor|kopazar|klasgame|trendyol)/.test(norm) && /(mi|hangisi|karsilastir|daha ucuz|iyi|guvenilir|fark|ortalama)/.test(norm)) {
      const stats = db.prepare(`
        SELECT vendor_name, COUNT(*) as offer_count, ROUND(AVG(rating), 2) as avg_rating, ROUND(AVG(price), 2) as avg_price
        FROM vendor_offers
        GROUP BY vendor_name
        ORDER BY avg_rating DESC, avg_price ASC
      `).all();

      // Her üründe en ucuz satıcı sayısını hesapla
      const allProds = db.prepare('SELECT id FROM products').all();
      const winCounts = {};
      for (const p of allProds) {
        const best = getBestVendor(p.id);
        if (best) winCounts[best.vendor_name] = (winCounts[best.vendor_name] || 0) + 1;
      }

      const ranked = stats
        .map((s) => ({ ...s, wins: winCounts[s.vendor_name] || 0 }))
        .sort((a, b) => b.wins - a.wins);

      const lines = ranked
        .map((s) => `• **${s.vendor_name}** — ${s.wins} üründe en ucuz | Puan: **${s.avg_rating}/10** | ${s.offer_count} aktif teklif`)
        .join('\n');

      const leader = ranked[0];
      return res.status(200).json({
        reply: `Canlı satıcı verilerini karşılaştırdım! Şu an en fazla üründe lider fiyat sunan mağaza **${leader.vendor_name}** (${leader.wins} ürün):\n\n${lines}\n\nHer ürün kartına tıklayarak tüm mağazaları yan yana kıyaslayabilirsiniz.`,
        intent: 'vendor_compare',
        cards: [],
        suggestions: ['En ucuz Valorant VP hangisi?', 'En karlı PUBG UC paketi?', 'Aktif kupon kodları neler?'],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 5. Güvenlik / Teslimat / Ödeme / İade / Hakkında
    if (/(guvenilir|guvenlik|dolandirici|3d secure|teslimat|kac dakika|ne zaman gelir|odeme|papara|havale|kart|iade|destek|nasil calisir|epakce nedir|hakkinda|yapay zeka|local|yerel)/.test(norm) && !game) {
      let answer = '';
      if (/(yapay zeka|local|yerel)/.test(norm)) {
        answer = 'Ben **%100 yerel** çalışan bir yapay zeka asistanıyım. Hiçbir harici ücretli API kullanmadan Türkçe sorularınızı analiz ediyor; SQLite veritabanındaki canlı epin fiyatları, satıcı puanları, kuponlar ve birim maliyet hesaplarını anında yorumluyorum.';
      } else if (/(odeme|papara|havale|kart)/.test(norm)) {
        answer = 'Epakçe doğrudan ödeme almaz; sizi yetkili satıcılara yönlendirir. Satıcılarda **Papara, Kredi/Banka Kartı (3D Secure), Havale/EFT, Fast, Tosla ve Ininal** yöntemleri desteklenir. Havale/EFT ile bazı mağazalarda ekstra bonus bakiye kazanabilirsiniz.';
      } else if (/(teslimat|kac dakika|ne zaman gelir)/.test(norm)) {
        answer = 'Tüm listelenen yetkili satıcılarda **anında dijital teslimat** yapılır:\n• E-Pin kodları (Valorant, LoL, Steam, Roblox) ortalama **10-60 saniye** içinde ekranda & SMS/Mail ile teslim edilir.\n• PUBG Mobile UC yüklemeleri oyuncu ID ile **1-3 dakikada** otomatik yansır.';
      } else if (/(iade)/.test(norm)) {
        answer = 'Dijital e-pin kodları kişiye özel ve tek kullanımlık olduğundan kullanılmamış/görüntülenmemiş siparişlerde satıcının iade koşulları geçerlidir. Sorun yaşarsanız ilgili satıcının **7/24 canlı desteği** üzerinden sipariş kodunuzla işlem yapabilirsiniz.';
      } else {
        answer = '**Epakçe**, ByNoGame, Oyunfor, Kopazar, Klasgame ve Trendyol gibi **yetkili ve 3D Secure korumalı** mağazaların epin fiyatlarını tek ekranda karşılaştırmanızı sağlar.\n• Satıcı puanları 9.5–9.9/10 aralığındadır.\n• Alışverişiniz doğrudan seçtiğiniz resmi satıcı üzerinden tamamlanır.';
      }
      return res.status(200).json({
        reply: answer,
        intent: 'faq',
        cards: [],
        suggestions: defaultChips.slice(0, 4),
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 6. Bütçe Bazlı Öneri ("300 TL bütçem var", "500 lira altı")
    const isBudget = /(butce|lira|tl|param|kadar|alti|altinda|en fazla|maks|max|civar)/.test(norm) && nums.length > 0;
    if (isBudget) {
      const budget = Math.max(...nums);
      let sql = 'SELECT * FROM products WHERE lowest_price <= ?';
      const params = [budget];
      if (game) {
        sql += ' AND game_id = ?';
        params.push(game.id);
      }
      sql += ' ORDER BY lowest_price DESC, drop_percentage DESC LIMIT 4';
      const rows = db.prepare(sql).all(...params);

      if (rows.length > 0) {
        return res.status(200).json({
          reply: `**${formatTL(budget)}** bütçenizle${game ? ` **${game.label}** kategorisinde` : ''} alabileceğiniz en avantajlı **${rows.length} paket**:`,
          intent: 'budget_recommendation',
          cards: rows.map(toProductCard),
          suggestions: ['Aktif kupon kodları neler?', 'Günün en çok düşen fırsatları', 'Birim maliyet hesapla'],
          meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
        });
      }
      return res.status(200).json({
        reply: `**${formatTL(budget)}** altında${game ? ` ${game.label}` : ''} paket bulamadım. En uygun fiyatlı başlangıç paketimiz **PUBG Mobile 60 UC (36,50 TL)** ve **Steam 50 TL (48,50 TL)**.`,
        intent: 'budget_empty',
        cards: db.prepare('SELECT * FROM products ORDER BY lowest_price ASC LIMIT 3').all().map(toProductCard),
        suggestions: ['En ucuz Steam cüzdan kodu', 'Aktif kupon kodları neler?'],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 7. Birim Maliyet / "En karlı paket" / "X VP lazım"
    if (/(en karli|karli|birim|tasarruf|hesapla|mantikli|hangisi avantajli|lazim|ihtiyac)/.test(norm) && (game || nums.length > 0)) {
      const calcGame = game ? game.id : 'val';
      const supported = ['val', 'pubg', 'lol', 'roblox', 'fc25'];
      const targetGame = supported.includes(calcGame) ? calcGame : 'val';
      const needed = nums.length > 0 ? nums[0] : 0;
      const calc = EpinPriceService.calculatePackEfficiency(targetGame, needed);
      const best = calc.best_value_pack;
      const unitStr = best.unit_price.toFixed(3);

      let text = `**${best.title}** şu an birim bazında **en karlı paket**! Fiyatı **${formatTL(best.price)}** (birim maliyet: **${unitStr} TL**).`;
      if (calc.savings_report) {
        text += `\n\n**${needed} birim** ihtiyacınızda küçük paket yerine en verimli paketi tercih ederseniz tahmini **${formatTL(calc.savings_report.savings_tl)} tasarruf** edersiniz (yaklaşık ${formatTL(calc.savings_report.best_cost)}).`;
      }

      const matchingProds = db.prepare('SELECT * FROM products WHERE game_id = ? ORDER BY lowest_price DESC LIMIT 2').all(targetGame);
      return res.status(200).json({
        reply: text,
        intent: 'unit_analysis',
        cards: matchingProds.map(toProductCard),
        suggestions: ['Aktif kupon kodları neler?', 'Birim hesaplayıcıyı aç', 'Fiyatı düşen ürünler'],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 8. Günün Fırsatları / En Çok Düşenler
    if (/(firsat|indirim|ucuz|dusen|kampanya|en cok satan|populer|oneri|oner)/.test(norm) && !game) {
      const drops = db.prepare('SELECT * FROM products ORDER BY drop_percentage DESC, rating_count DESC LIMIT 4').all();
      return res.status(200).json({
        reply: 'Günün en yüksek indirim oranına sahip **fiyatı düşen fırsat paketleri** burada:',
        intent: 'deals',
        cards: drops.map(toProductCard),
        suggestions: ['Aktif kupon kodları neler?', 'En ucuz Valorant VP hangisi?', '300 TL bütçem var'],
        meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
      });
    }

    // 9. Oyun + Miktar / Doğrudan Ürün Arama
    if (game) {
      let rows = [];
      if (nums.length > 0) {
        const targetAmount = nums[0];
        const allForGame = db.prepare('SELECT * FROM products WHERE game_id = ? ORDER BY lowest_price ASC').all(game.id);
        const exact = allForGame.filter((p) => {
          const m = p.title.match(/\d+/);
          return m && Number(m[0]) === targetAmount;
        });
        rows = exact.length > 0
          ? exact
          : allForGame
              .map((p) => {
                const m = p.title.match(/\d+/);
                const val = m ? Number(m[0]) : 0;
                return { p, diff: Math.abs(val - targetAmount) };
              })
              .sort((a, b) => a.diff - b.diff)
              .slice(0, 3)
              .map((x) => x.p);
      } else {
        const order = /(pahali|buyuk|mega|yuksek|en karli)/.test(norm) ? 'DESC' : 'ASC';
        rows = db.prepare(`SELECT * FROM products WHERE game_id = ? ORDER BY lowest_price ${order} LIMIT 4`).all(game.id);
      }

      if (rows.length > 0) {
        const top = rows[0];
        const topVendor = getBestVendor(top.id);
        return res.status(200).json({
          reply: `**${game.label}** için canlı fiyatları getirdim! Öne çıkan en uygun seçenek: **${top.title}** — **${formatTL(top.lowest_price)}** (${topVendor ? topVendor.vendor_name : 'Yetkili satıcı'}). Detaylar ve tüm satıcıları kıyaslamak için karta dokunabilirsiniz:`,
          intent: 'product_search',
          cards: rows.map(toProductCard),
          suggestions: [
            `En karlı ${game.label} paketi?`,
            'Aktif kupon kodları neler?',
            'ByNoGame mi Oyunfor mu ucuz?'
          ],
          meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
        });
      }
    }

    // 10. Genel Metin Arama (Fuzzy fallback over SQLite)
    const tokens = norm.split(' ').filter((t) => t.length >= 3);
    if (tokens.length > 0) {
      const allProducts = db.prepare('SELECT * FROM products').all();
      const scored = allProducts
        .map((p) => {
          const hay = normalizeTr(`${p.title} ${p.game_name} ${p.description} ${p.tags || ''}`);
          let score = 0;
          tokens.forEach((tok) => {
            if (hay.includes(tok)) score += 2;
          });
          return { p, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((x) => x.p);

      if (scored.length > 0) {
        return res.status(200).json({
          reply: `"${rawMsg}" aramanızla eşleşen **${scored.length} ürün** buldum:`,
          intent: 'fuzzy_search',
          cards: scored.map(toProductCard),
          suggestions: ['Aktif kupon kodları neler?', 'Günün en çok düşen fırsatları'],
          meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
        });
      }
    }

    // 11. Akıllı yönlendirme fallback
    return res.status(200).json({
      reply: `Bunu tam anlayamadım ama size hemen yardımcı olabilirim! Örneğin bana bir **oyun adı**, **bütçe**, **kupon** veya **mağaza karşılaştırması** sorabilirsiniz:`,
      intent: 'fallback',
      cards: [],
      suggestions: defaultChips,
      meta: { engine: 'local-nlp-sqlite', latency_ms: Date.now() - started }
    });
  }
}

module.exports = AssistantController;
