# 授業ライブコメント

英語授業などで、学生が匿名コメント・スタンプ・投票・質問をリアルタイムに投稿できる Web アプリです。教員はルームを作成し、表示画面を教室のスクリーンに投影して、コメントやアクティビティの結果をその場で確認できます。

Firebase Hosting と Firebase Realtime Database を使う静的サイトとして動きます。

## 主な機能

- 4桁から6桁のルームコードで授業用ルームを作成
- 学生は QR コードまたはルームコードで参加
- 匿名コメント、スタンプ、返信、投稿取り消し
- ニックネーム表示のオン・オフ
- コメントの一時停止、全コメント削除、ルーム終了
- 流れるコメント表示とチャット表示の切り替え
- 参加人数、コメント数、授業タイマーの表示
- 理解度メーターによるリアルタイム把握
- コメント CSV エクスポート
- 複数ルームの比較

## アクティビティ

管理パネルから、授業中に次のアクティビティを開始できます。

- 投票
- ワードクラウド
- Q&A
- スケール評価
- クイズ
- 付箋
- ピア評価
- ロールプレイ
- グループ活動
- 相互添削
- 早押しクイズ

## 画面構成

| ファイル | 用途 |
| --- | --- |
| `index.html` | ルーム作成、学生のルーム参加 |
| `display.html` | 教員用の表示画面、管理パネル |
| `post.html` | 学生用の投稿画面 |
| `compare.html` | 複数ルームの比較画面 |
| `css/style.css` | 画面スタイル |
| `js/room.js` | ルーム作成・参加処理 |
| `js/display.js` | 教員画面・管理機能・アクティビティ表示 |
| `js/post.js` | 学生投稿画面・アクティビティ回答 |
| `js/word-filter.js` | NG ワードフィルタ |
| `js/firebase-config.js` | Firebase 接続設定 |

## セットアップ

Firebase プロジェクトを用意し、Realtime Database を有効化してください。

`js/firebase-config.js` に Firebase の Web アプリ設定を入れます。

```js
const firebaseConfig = {
  apiKey: "...",
  authDomain: "...",
  databaseURL: "...",
  projectId: "...",
  storageBucket: "...",
  messagingSenderId: "...",
  appId: "..."
};
```

Realtime Database のルールは `firebase-rules.json` を参考に設定します。Firebase Console の Realtime Database の Rules 画面から貼り付けるか、Firebase CLI の設定に合わせて適用してください。

## ローカルで確認する

静的ファイルだけで構成されているため、簡易サーバーで確認できます。

```bash
python3 -m http.server 8000
```

ブラウザで次の URL を開きます。

```text
http://localhost:8000/
```

QR コードは現在のオリジンを元に生成されるため、`file://` で直接開くより、ローカルサーバーまたは Firebase Hosting 上で確認するのがおすすめです。

## Firebase Hosting にデプロイする

Firebase CLI を使ってデプロイします。

```bash
firebase login
firebase use class-live-comment
firebase deploy --only hosting
```

`.firebaserc` では、デフォルトプロジェクトとして `class-live-comment` を指定しています。別の Firebase プロジェクトを使う場合は、`.firebaserc` と `js/firebase-config.js` を変更してください。

## 授業での使い方

1. `index.html` を開き、教員用エリアで管理 PIN を入力してルームを作成します。
2. `display.html` が開いたら、表示された QR コードまたはルームコードを学生に共有します。
3. 学生は QR コードまたはルームコードから `post.html` に入り、コメントやスタンプを投稿します。
4. 教員は管理パネルからコメント受付、表示モード、タイマー、各種アクティビティを操作します。
5. 授業後、必要に応じてコメントやピア評価を CSV 出力します。

## 無料枠を超えないための接続制限

Firebase の Spark plan では Realtime Database の同時接続数に上限があります。このアプリでは、無料枠を超えにくくするため、`js/connection-limit.js` で次の安全上限を設定しています。

- アプリ全体の接続上限: 95
- 1ルームあたりの学生参加上限: 90

上限に達した場合、新しいルーム作成、学生参加、教員表示画面、ルーム比較の利用を停止し、時間をおいて再試行するよう案内します。教員画面、更新直後の一時的な接続、ブラウザの複数タブ分を考慮して、Firebase の上限より少し低い値にしています。

## 注意点

- Firebase の Web アプリ設定はブラウザに公開される前提の情報です。アクセス制御は Realtime Database Rules 側で設計してください。
- 管理 PIN はクライアント側でハッシュ比較しています。厳密な認証が必要な用途では、Firebase Authentication や Cloud Functions などを組み合わせてください。
- 学生が投稿する内容には個人情報や機密情報を含めない運用を推奨します。
- コメントやアクティビティのデータは Realtime Database に保存されます。授業後に不要なデータを削除する運用を決めてください。
