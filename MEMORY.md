# Nichi-Nichi Log — 專案記憶

## 決策與理由
- **2026-12-26 發布流程**：網站以 Firebase Hosting 的 `nichi-nichi.web.app` 為唯一正式站。每次更新正式站都要同步 `git push deploy main`；GitHub 只備份程式碼、**不建置網頁**（已移除 `.github/workflows/deploy.yml`）。理由：避免兩邊版本不一致。
- **2026-12-26 多帳本採用「子集合」設計**（`users/{uid}/ledgers/{ledgerId}/transactions`），否決的方案：
  - 在每筆紀錄加 `ledgerId` 欄位：每個查詢都要記得過濾，漏一處資料就混在一起。
  - 舊資料留在原處當主帳本、新帳本才用新路徑：資料永遠有兩種形狀，之後的查詢與備份都要處理特例。
  - 每個帳本一個假 uid：牽動 Auth 與規則。
- 旅行計畫與朋友清單跟著帳本分開（使用者決定；朋友原本設計為共用，上線後改為各自獨立）。分類／付款方式／設定為帳號層級共用。
- 舊資料搬移採「只複製、不刪除」。載入時完全不讀舊路徑（使用者指出帳本之間不該有耦合），搬移只由「設定 → 帳本 → 匯入舊資料」手動觸發。
- 刪除帳本只允許空的、非使用中的帳本；預設帳本 `main` 不能刪。

## 環境事實
- Firebase Auth 中只有 `wj209ing@gmail.com` 是真實使用者帳號，其餘 6 個是測試帳號（2026-12-26 使用者確認）。
- GitHub CLI 有兩個帳號登入，作用中的是 `jing-1808`；推送 `deploy` 用的是這個登入（repo 內已設定使用 gh 憑證）。
- `nichi-nichi/nichi-nichi.github.io` 倉庫開啟了 GitHub Push Protection，會誤判公開套件測試資料裡的字串。

## 錯誤經驗
- 編輯頁「刪除此筆資料」曾經刪到最新一筆（送出未定義的 `form.row`），2026-12-26 修正為送出 `form.id`。
- `importData` 曾把 `projects` 寫回使用者文件的舊陣列，之後每次載入都因 `deleteField` 未匯入而失敗；現已改寫入目前帳本的 `projects` 子集合。
- 規則部署的目標名稱是 `firestore:rules`，寫成 `firestore.rules` 會回報找不到目標。
- 舊資料搬移曾連續兩版失效（2026-12-26）：一是把 `count()` 函式當數字比較，二是把 `getCountFromServer(...)` 又包進 `getDocs()` 而拋錯。錯誤被 `try/catch` 吞掉，畫面完全沒有徵兆。教訓：背景搬移的錯誤一定要回報到畫面，並提供手動觸發按鈕。
- Firebase Hosting 預設讓瀏覽器快取程式檔一小時，修正發布後使用者仍跑到舊版。已在 `firebase.json` 把 js/html/css 設為 `no-cache`。
- 驗證 `js/api.js` 的方法：本機沒有 Java，無法跑 Firebase 模擬器。改用嚴格的記憶體假資料庫（`getDocs` 只接受查詢或集合、筆數是函式、批次上限 500、合併寫入、只回傳直屬文件）跑真正的 `api.js`。這套測試抓到過多個真實錯誤，改 `api.js` 後一定要跑。

## 待辦
- 使用者確認一切正常後，清除舊路徑 `users/{uid}/transactions`、`users/{uid}/projects` 的備份文件。
- 那組明碼 GitHub token 已從 remote 移除，但仍需使用者在 GitHub 手動撤銷。
- 線上規則中使用者文件的 `allow get: if true`（邀請功能已下線）可考慮收回，需使用者同意。
- Capacitor APK 需由使用者重新建置才會包含新功能。
