# Fashion from Home

**Kisi bhi city ya local market** ke clothing shops aur unke naye stock ko discover karne ke liye ek modern, clean, mobile-first web app (PWA-ready).

Customers bina app download kiye search kar sakte hain ki **kis city aur kis dukaan mein aaj kaisa naya stock aaya hai**, aur kisi bhi location ke shopkeepers sirf **10 seconds** mein apni shop register karke fresh arrival post kar sakte hain.

## Features

- **Open Multi-City Platform**: Koi bhi shopkeeper apni city/town aur market area daal kar apni shop register kar sakta hai — nayi city automatically filter dropdown mein add ho jaati hai.
- **Smart Search & Filters**: Search by shop name, item name, fabric, city, or area, plus filters for category (*Women, Men, Ethnic & Saree, Bridal & Wedding, Kids, Daily & Streetwear, Footwear, Accessories*), freshness (*Aaj Aaya / This Week*), and price range.
- **Shop Directory & Shop Profiles**: Har dukaan ka apna page — city/area, address, timings, Google Maps directions, Call/WhatsApp inquiry button, Follow option, aur live stock gallery.
- **Pre-filled WhatsApp Inquiry**: Ek click mein shopkeeper ko ready-made message ke saath inquiry bhej sakte hain aur views / WhatsApp clicks track hote hain.
- **Saved Wishlist & Followed Shops**: Shoppers apni pasand ke outfits aur shops save rakh sakte hain market jaane se pehle.
- **Shopkeeper Studio (10-Second Upload)**:
  - Open-location **Register New Shop** modal (City + Market/Area + Address)
  - Phone/laptop se photo upload (auto-compressed) ya sample presets
  - Price range, multi-size chips, freshness tag
  - 1-tap **Mark Sold Out / Restock** toggle, delete confirmation, aur shop analytics

## Design Direction

- **Palette**: Warm White (`#FAF8F5` / `#FFFFFF`), Charcoal Espresso (`#1F1B18`), Warm Terracotta (`#C25E3B`), and Fresh Sage (`#2B674A`).
- **Typography**: `Fraunces` (editorial serif headings) + `Plus Jakarta Sans` (clean modern UI).
- **Responsive**: Desktop editorial grid, tablet layout, and mobile bottom-tab navigation.

## Demo Data Notice

Is prototype mein sample multi-city shops aur placeholder contact numbers preloaded hain. Shopkeeper changes (new shops, posted items, saves, analytics) filhaal browser ke `localStorage` mein save hote hain taaki aap turant demo par test kar sakein.

## Run Locally

```bash
node server.js
```

Open `http://localhost:8080` in your browser. (Zero external npm packages required!)

## Free Hosting

- **GitHub Pages**: Settings → Pages → Deploy from branch `initial-app` / `/ (root)`.
- **Netlify / Vercel**: Connect this GitHub repo — every push auto-deploys in seconds!

## Next Steps (Production Roadmap)

- Connect real backend database & image storage (e.g., Firestore + Firebase Auth / Google Sign-In for verified shopkeepers).
- Add city auto-detection / pincode search for hyper-local discovery.
- Add WhatsApp Business notification alerts for followers when a shop posts fresh stock.
- Add auto-archive timer (15–30 din purana stock archive ho jaye).
