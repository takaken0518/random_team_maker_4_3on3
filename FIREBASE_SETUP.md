# Firebase Realtime Database 連携セットアップ手順

このツールを GitHub Pages 上で公開したまま、**同じ URL で複数人がリアルタイムにチーム振り分けやトーナメント進行状況を閲覧**できるようにするための設定手順です（Firebase の無料 Spark プランで動作します）。

---

## 1. Firebase プロジェクトを作成する
1. [Firebase Console](https://console.firebase.google.com/) に Google アカウントでログインします。
2. **「プロジェクトを追加」** をクリックし、任意のプロジェクト名（例: `smash-3on3-draft`）を入力して作成します（Google アナリティクスは不要なら OFF で構いません）。

## 2. Realtime Database を作成する
1. 左メニューの **「構築」→「Realtime Database」** を開きます。
2. **「データベースを作成」** をクリックします。
3. ロケーションは最寄りの地域（例: `asia-southeast1` シンガポール等）を選択します。
4. 初期セキュリティルールは **「ロックモードで開始」**（どちらでも次で上書きします）を選んで **「有効にする」** をクリックします。

## 3. セキュリティルールを適用する
本プロジェクトに含まれている [`database.rules.json`](./database.rules.json) を使うことで、以下の権限分離が有効になります。
- **閲覧専用 URL (`?session=<ID>`)**: セッション ID を知っている人は誰でも閲覧可能（一覧取得や改ざんは不可）
- **運営（編集）用キー**: セッション作成時に設定した編集キー（8文字以上）を知っている端末のみ更新可能

手順:
1. Realtime Database 画面の上部タブ **「ルール」** を開きます。
2. `database.rules.json` の内容をすべてコピーして貼り付けます。
3. **「公開」** をクリックします。

## 4. ウェブアプリを登録して設定を反映する
1. Firebase Console 左上の歯車アイコン → **「プロジェクトの設定」** を開きます。
2. 下部の「マイアプリ」から **`</>`（ウェブ）** アイコンをクリックし、任意のアプリ名を入力して **「アプリを登録」** します。
3. 表示された `firebaseConfig` オブジェクト（`apiKey`, `authDomain`, `databaseURL` など）をコピーします。
   - **重要**: `databaseURL` が含まれていることを確認してください（もし表示されない場合は、Realtime Database 画面の上部に表示されている `https://...firebasedatabase.app` の URL を `databaseURL` に入力してください）。
4. 本プロジェクトの [`js/firebase-config.js`](./js/firebase-config.js) を開き、`FIREBASE_CONFIG` に貼り付けます。

```js
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSy...",
  authDomain: "your-project.firebaseapp.com",
  databaseURL: "https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "123456789012",
  appId: "1:123456789012:web:abcdef123456",
};
```

> **※ GitHub Pages に反映する前に手元で試したい場合**
> アプリ右上の「ローカル保存」バッジ（または画面下の「☁ セッション共有」）を開き、「Firebase 接続設定」欄に `firebaseConfig` を貼り付けて一時保存することもできます（お使いのブラウザのみに保存されます）。

## 5. GitHub Pages へデプロイする
`js/firebase-config.js` を保存してコミットし、`deploy.bat`（または `git push -u origin main`）を実行すれば公開完了です。

---

## 使い方（配信・大会運営時）
1. 運営がページを開き、ヘッダーの **「ローカル保存」** または下部バーの **「☁ セッション共有」** から **新しい共有セッションを作成** します。
2. 参加者・視聴者には **「閲覧用 URL」**（`?session=...`）を共有します。
   - 閲覧専用モードになり、抽選や勝敗操作ボタンは非表示になります。
   - 運営がドラフトを進めたり勝敗を記録したり、タブ（チームドラフト / トーナメント表）を切り替えると、閲覧者の画面にもリアルタイムで反映されます。
3. 別の PC やスマホからも運営操作を行いたい場合は、**「運営用 URL」**（`?session=...&edit=...`）または **「編集キー」** を運営スタッフ間で共有してください。
   - 配信画面に編集キーが映り込まないよう、運営用 URL を開いた直後に URL バーから `&edit=...` は自動的に消去され、ブラウザ内に安全に記憶されます。
