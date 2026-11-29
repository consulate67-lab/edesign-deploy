# Shopify kanalı — durum ve eksikler (2026-11-30)

## Ne çalışıyor (güncel)

| Alan | Durum |
|------|--------|
| App URL `/shopify` + App Bridge / idToken | Var |
| Katalog (galeri listing + `hazir:` hazır şablonlar) | Var |
| Ülke / belge türü / sektör filtreleri | Var |
| Mağaza profili API → form doldurma | Var |
| Sipariş → UBL XML önizleme | Var |
| Hafif marka (logo, renk, unvan, banka) | Var (`applyBrand`) |
| Tam editör iframe `/shopify/editor` (XsltEditor) | Var (yeniden build şart) |
| Editör → parent `postMessage` + `workingXslt` | Var |
| Shopify Billing (one-time) + stub / free download | Var |
| Compliance webhooks iskeleti | Var |
| Admin: galeri → Shopify yayın / fiyat / ülke | Var |

## Bu turda bağlananlar (editör kullanımı)

1. **Editör paketi** ana XsltEditor ile yeniden build edilecek (logo gizle, grup hizalama, indirme düzeltmesi vb.).
2. **Özelleştir → Tam editör:** form markası (logo/renk/banka) editöre boot XSLT olarak taşınır.
3. **İndirme:** `workingXslt` varsa galeri orijinali değil editör çıktısı indirilir (`POST .../export`).
4. **Markalı indir:** editör XSLT’si üzerine brand uygulanır (`body.xslt`).
5. **Canlı önizleme:** form alanları XSLT’ye brand ile yansır (önceden yalnız XML supplier patch vardı).

## Eksikler / riskler (öncelik sırasıyla)

### P0 — App Store / satış
- [ ] **Public distribution** uygulaması + App Store listing (Custom app Billing kullanamaz)
- [ ] Production’da `SHOPIFY_BILLING_ENABLED=1`, `SHOPIFY_FREE_DOWNLOAD` kapalı
- [ ] Compliance webhook’ların Partner Dashboard’da konuları bağlandığının doğrulanması
- [ ] Review notları: “XSLT görünüm satışı; Shopify Order → mali e-belge kesmez” netliği

### P1 — Ürün tutarlılığı
- [ ] Editörde **Kaydet / Onay** edxdocu hesap hakkı ile karışabilir (Shopify entitlement ayrı); UX metni ayrılmalı
- [ ] `design_url` (ana site `?shopify_gallery=`) hâlâ var; gömülü editör tercih edilmeli, dış link ikincil
- [ ] Hazır şablon `materialize` → galeri kopyası birikir; temizlik / tekilleştirme yok
- [ ] Önizleme tarayıcı `XSLTProcessor` ile (Chrome uyarıları); büyük şablonlarda yavaşlık

### P2 — Marka / şablon kalitesi
- [ ] Çoğu şablonda `{{EDX_LOGO_URL}}` / `data-edx-logo` yok → logo body başına ekleniyor (yerleşim kaba)
- [ ] Accent yalnız `#1e3a8a` / `#1e40af` değiştiriliyor; diğer paletler kaçabilir
- [ ] Çoklu banka satırı XML’e kısmen; XSLT bank bloğu tek `data-edx-bank`

### P3 — Büyüme
- [ ] Tekrarlayan abonelik / mağaza başına paket yok (one-time charge)
- [ ] Theme app extension / checkout branding yok (bilinçli kapsam dışı)
- [ ] Çok dilli Shopify UI (şu an TR ağırlıklı)
- [ ] Otomatik test (Playwright App Bridge) yok

## Operasyon checklist

```bash
npm run build:shopify-editor   # shopify-app/editor
npm run deploy:web             # dist-web + FTP
railway up --service edesign-deploy --detach --no-gitignore
```

Env (Railway): `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, isteğe `SHOPIFY_BILLING_*`, `SHOPIFY_APP_SECRET`.

## Özet cümle

Kanal iskeleti ve tam editör yolu hazır; asıl boşluk **App Store / Public Billing** ve şablonlarda **marka yer tutucularının** sistematik olması. Editör çıktısının indirmeye bağlanması bu turda kapatıldı.
