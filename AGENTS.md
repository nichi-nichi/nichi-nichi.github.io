# Nichi-Nichi Log — 工作指示

## 部署與推送（每次都先核對目的地）
- Firebase 一律明確帶 `--project project-2096109701191973112`。這個目錄下 CLI 記住的作用中專案是別的專案（JING），沒帶 `--project` 會部署到錯的地方。
- 正式站：`npm run deploy:prod`（`nichi-nichi.web.app`）。測試站：`npm run deploy:beta`（`nichinichi-beta.web.app`）。順序：先 beta，使用者確認後才上正式。
- **每次更新正式站都要同步 `git push deploy main`**（2026-12-26 使用者決策）。GitHub 只作為程式碼備份，**不建置網頁**：`nichi-nichi.github.io` 不是發布目標，倉庫內也不要再加入 GitHub Pages 的工作流程。
- **不要用**裸的 `firebase deploy`（會同時發兩個站）或 `--only hosting:prod`（target 指向預設站，不是正式站）。
- 規則：`firebase deploy --only firestore:rules --project ...`（冒號）。部署前先比對線上版本。
- Git 推送目標是 `deploy` remote（`nichi-nichi/nichi-nichi.github.io` 的 `main`，僅備份、不建置網頁）。`origin` 屬於另一個 GitHub 帳號，目前不推送。
- 推送前先 `git push --dry-run deploy main` 核對目的地。

## 架構
- Vue 3 全域版 + Tailwind CDN，無建置步驟。頁面是 Options API 元件加內嵌 template，只透過 `API.*`（`js/api.js`）與 props/events 溝通，不直接碰 Firestore。
- 所有 Firestore 存取集中在 `js/api.js`；新增資料存取一律加在這裡。
- `nichinichi-app/www/` 是手動鏡像且有進 git：改完 `js/`、`index.html` 要複製過去，用 `diff -rq js nichinichi-app/www/js` 驗證。
- 沒有自動化測試。改完至少跑 `node --input-type=module --check < file`（專案是 CommonJS，直接 `node --check` 會失敗）。

## 資料模型
- 帳本（ledger）：`users/{uid}/ledgers/{ledgerId}`，其下 `transactions`、`projects` 子集合各自獨立。`users/{uid}.activeLedgerId` 記錄使用中的帳本，預設帳本 id 固定為 `main`。
- 帳號層級共用：`config`、`categories`、`paymentMethods`、`shared_links`。
- 朋友清單存在帳本文件上（`ledgers/{ledgerId}.friends`），每個帳本各自獨立；使用者文件上舊的 `friends` 欄位已不再使用。
- 舊路徑 `users/{uid}/transactions`、`users/{uid}/projects` 是帳本功能上線前的**備份**，App 載入時完全不讀取。唯一的搬移方式是設定 → 帳本 →「匯入舊資料到主帳本」（只複製不刪除）。真實使用者的帳號文件上有 `legacyBackupNote` 欄位說明這件事。確認無誤後可刪除舊路徑。
- `node_modules` 不進版控（已加入 `.gitignore`）。
- 分享連結帶 `ledgerId`，固定指向建立當下的帳本；沒有 `ledgerId` 的舊連結對應 `main`。
- 總額全是前端即時加總，資料庫不存彙總值。

## 注意
- `firestore.rules` 曾經與線上版本長期不一致（規則是在主控台改的）。2026-12-26 已以線上版為底重建並加進 `firebase.json`；之後改規則一律改檔案再部署。
- Firestore SDK 由 CDN 載入 10.7.1：筆數查詢用 `getCountFromServer`，沒有 `getCountFromQuery`。
- Firestore 規則不會自動延伸到子集合，新路徑一定要加規則。
