/**
 * 軽量 i18n。プロダクト名は brand.ts の PRODUCT_NAME を {product} で差し込む。
 * UI とサーバー送信メールの静的文言だけを対象にし、ユーザー入力は翻訳しない。
 */
export type Locale = "ja" | "en";

export const LOCALES = ["ja", "en"] as const;

type Localized = { ja: string; en: string };

export const MESSAGES = {
  "common.retry": { ja: "再試行", en: "Retry" },
  "common.connectionFailed": { ja: "接続に失敗しました。", en: "Failed to connect." },
  "common.notFound": { ja: "ページが見つかりません", en: "Page not found" },
  "common.notFoundDescription": {
    ja: "お探しのページは存在しないか、移動した可能性があります。URL をご確認ください。",
    en: "The page you are looking for does not exist or may have been moved. Check the URL.",
  },
  "common.goHome": { ja: "ホームへ", en: "Go to home" },
  "error.title": { ja: "問題が発生しました", en: "Something went wrong" },
  "error.body": {
    ja: "ページの表示中にエラーが発生しました。再読み込みで復旧する場合があります。",
    en: "An error occurred while displaying this page. Reloading may fix it.",
  },
  "error.reload": { ja: "再読み込み", en: "Reload" },
  "error.goOverview": { ja: "概要へ", en: "Go to overview" },
  "common.backOverview": { ja: "概要に戻る", en: "Back to overview" },
  "common.backHome": { ja: "ホームに戻る", en: "Back to home" },
  "common.language": { ja: "言語", en: "Language" },
  "common.switchToEnglish": { ja: "英語に切り替え", en: "Switch to English" },
  "common.switchToJapanese": { ja: "日本語に切り替え", en: "Switch to Japanese" },

  "nav.overview": { ja: "概要", en: "Overview" },
  "nav.preview": { ja: "プレビュー", en: "Preview" },
  "nav.docs": { ja: "使い方", en: "Guide" },
  "nav.pricing": { ja: "無料β", en: "Free beta" },
  "nav.login": { ja: "ログイン", en: "Log in" },
  "nav.signup": { ja: "新規登録", en: "Sign up" },
  "nav.menu": { ja: "メニュー", en: "Menu" },
  "nav.search": { ja: "検索 (⌘K)", en: "Search (⌘K)" },
  "nav.searchAria": { ja: "検索", en: "Search" },
  "nav.docsAria": { ja: "使い方", en: "Guide" },
  "nav.notifications": { ja: "通知", en: "Notifications" },
  "nav.logout": { ja: "ログアウト", en: "Log out" },
  "nav.displayMode": { ja: "表示: {mode}", en: "Theme: {mode}" },
  "nav.themeSystem": { ja: "端末の設定に合わせる", en: "Match system" },
  "nav.themeLight": { ja: "ライト", en: "Light" },
  "nav.themeDark": { ja: "ダーク", en: "Dark" },

  // ルートごとの document.title。"{page} | {product}" の形で組み立てる。
  "page.title.home": { ja: "概要", en: "Overview" },
  "page.title.login": { ja: "ログイン", en: "Log in" },
  "page.title.signup": { ja: "新規登録", en: "Sign up" },
  "page.title.docs": { ja: "使い方", en: "Guide" },
  "page.title.pricing": { ja: "無料β", en: "Free beta" },
  "page.title.preview": { ja: "プレビュー", en: "Preview" },
  "page.title.terms": { ja: "利用規約", en: "Terms of service" },
  "page.title.privacy": { ja: "プライバシーポリシー", en: "Privacy policy" },
  "page.title.licenses": { ja: "ライセンス", en: "Licenses" },
  "page.title.groups": { ja: "グループ", en: "Groups" },
  "page.title.notFound": { ja: "ページが見つかりません", en: "Page not found" },

  // シリーズ共通フッター。
  "footer.github": { ja: "GitHub (issues)", en: "GitHub (issues)" },
  "footer.contact": { ja: "お問い合わせ", en: "Contact" },

  "auth.titleLogin": { ja: "ログイン", en: "Log in" },
  "auth.titleSignup": { ja: "新規登録", en: "Create account" },
  "auth.titleCode": { ja: "認証コードを入力", en: "Enter verification code" },
  "auth.sendFailed": {
    ja: "認証コードを送信できませんでした。時間をおいて再試行してください。",
    en: "Couldn't send the verification code. Please try again later.",
  },
  "auth.sentNotice": {
    ja: "{email} に認証コードを送信しました。5分以内に入力してください。",
    en: "We sent a verification code to {email}. Enter it within 5 minutes.",
  },
  "auth.expired": {
    ja: "認証コードの有効期限が切れています。再送信してください。",
    en: "The verification code has expired. Please send a new one.",
  },
  "auth.tooMany": {
    ja: "試行回数が多すぎます。認証コードを再送信してください。",
    en: "Too many attempts. Please send a new verification code.",
  },
  "auth.wrongCode": { ja: "認証コードが違います。", en: "The verification code is incorrect." },
  "auth.rateLimited": {
    ja: "試行回数が上限に達しました。時間をおいてから再試行してください。",
    en: "Too many requests. Please wait before trying again.",
  },
  "auth.connectionFailed": {
    ja: "サーバーと通信できませんでした。接続を確認して再試行してください。",
    en: "Couldn't reach the server. Check your connection and try again.",
  },
  "auth.serverError": {
    ja: "サーバー側でエラーが発生しました。時間をおいて再試行してください。改善しない場合はお問い合わせください。",
    en: "A server error occurred. Please wait and try again. If it persists, please contact us.",
  },
  "auth.validation.emailRequired": {
    ja: "メールアドレスを入力してください。",
    en: "Please enter your email address.",
  },
  "auth.validation.emailInvalid": {
    ja: "メールアドレスの形式が正しくありません。",
    en: "Please enter a valid email address.",
  },
  "auth.validation.codeRequired": {
    ja: "認証コード (6桁) を入力してください。",
    en: "Please enter the 6-digit verification code.",
  },
  "auth.codeLabel": { ja: "認証コード (6桁)", en: "Verification code (6 digits)" },
  "auth.codeSentTo": { ja: "{email} 宛に送信しました", en: "Sent to {email}" },
  "auth.login": { ja: "ログイン", en: "Log in" },
  "auth.signup": { ja: "登録する", en: "Create account" },
  "auth.resendIn": { ja: "認証コードを再送信 ({seconds}秒)", en: "Resend code ({seconds}s)" },
  "auth.resend": { ja: "認証コードを再送信", en: "Resend code" },
  "auth.changeEmail": { ja: "メールアドレスを変更", en: "Change email address" },
  "auth.emailLabel": { ja: "メールアドレス", en: "Email address" },
  "auth.inviteLabel": { ja: "グループ招待コード (任意)", en: "Group invite code (optional)" },
  "auth.inviteHelp": {
    ja: "コードがあると、そのグループに参加申請できます。グループの管理者が承認すると中身を利用できます。",
    en: "With a code you can request to join that group. You get access once a group admin approves.",
  },
  "auth.sendCode": { ja: "認証コードを送信", en: "Send verification code" },
  "auth.captionSent": {
    ja: "パスワードは不要です。メールの認証コードだけで続行できます。",
    en: "No password needed — continue with the code from your email.",
  },
  "auth.captionLogin": {
    ja: "登録済みのメールアドレスに認証コードを送ります。初めての方は新規登録から。",
    en: "We'll email a code to your registered address. First time here? Create an account.",
  },
  "auth.captionSignup": {
    ja: "入力したメールアドレスに認証コードを送ります。登録するとすぐにグループを作成・参加できます。",
    en: "We'll email a code to the address you enter. Once registered you can create or join groups right away.",
  },
  "auth.toOverview": { ja: "概要ページへ", en: "Back to overview" },
  "auth.toLogin": { ja: "ログインはこちら", en: "Log in instead" },
  "auth.toSignup": { ja: "初めての方は新規登録", en: "Create an account" },

  "home.tagline": { ja: "チーム用データ包括管理システム", en: "Integrated data management for teams" },
  "home.heroBody": {
    ja: "チームの決定事項・タスク・出欠・共有ファイル・議事録を1か所で管理します。 すべての変更は履歴に残り、リアルタイムで全員に同期されます。",
    en: "Manage decisions, tasks, attendance, shared files, and meeting notes in one place. Every change is recorded in history and synced to everyone in real time.",
  },
  "home.openApp": { ja: "アプリを開く", en: "Open app" },
  "home.loginSignup": { ja: "ログイン / 新規登録", en: "Log in / Sign up" },
  "home.joinBeta": { ja: "無料βに参加", en: "Join the free beta" },
  "home.viewPreview": { ja: "プレビューを見る", en: "View preview" },
  "home.viewDocs": { ja: "使い方を見る", en: "Read the guide" },
  "home.marquee": {
    ja: "{product} — チームの決定事項・タスク・出欠・ファイル・議事録をひとつに — ",
    en: "{product} — decisions, tasks, attendance, files, and notes in one place — ",
  },
  "home.latestTitle": { ja: "最新機能の使い方", en: "How to use the latest features" },
  "home.latestBody": {
    ja: "カレンダー、繰り返し、テンプレート、自動化、ダイジェスト、横断検索を画面ごとに解説しています。",
    en: "Screen-by-screen guides for the calendar, recurrence, templates, automation, digest, and cross-group search.",
  },
  "home.startAuthed": { ja: "まずはログインして使い始めましょう。", en: "Log in to get started." },
  "home.startAnon": { ja: "まずはアカウントを作成して使い始めましょう。", en: "Create an account to get started." },
  "home.footerTerms": { ja: "利用規約", en: "Terms of service" },
  "home.footerPrivacy": { ja: "プライバシーポリシー", en: "Privacy policy" },
  "home.footerLicenses": { ja: "オープンソースライセンス", en: "Open-source licenses" },
  "home.footerDocs": { ja: "使い方", en: "Guide" },

  // 公開トップの広告枠。ステマ規制対応で枠の直上に「広告」(PR 枠は「PR」) だけを小さく出す。
  "ads.label": { ja: "広告", en: "Advertisement" },
  "ads.prLabel": { ja: "PR", en: "PR" },
  "ads.prTitle": { ja: "branchead studio の関連サービス", en: "Related services from branchead studio" },
  "ads.prBody": {
    ja: "この枠は Oyster 自身のプロモーションです。広告ではありません。",
    en: "This slot promotes Oyster itself. It is not an advertisement.",
  },

  "home.sections.board.title": { ja: "ボード", en: "Board" },
  "home.sections.board.body": {
    ja: "タスクとファイルを 予定 / 進行中 / 完了 の 3 列で整理します。カードはドラッグ&ドロップで移動でき、変更はリアルタイムで全員の画面に反映されます。",
    en: "Organize tasks and files into To do / In progress / Done. Drag and drop cards to move them, and changes reach everyone in real time.",
  },
  "home.sections.calendar.title": { ja: "カレンダー / タイムライン", en: "Calendar / Timeline" },
  "home.sections.calendar.body": {
    ja: "グループのイベントと期限タスクを月グリッドとタイムラインで確認できます。出欠の回答状況もその場で分かります。",
    en: "See group events and due tasks in a month grid and timeline. Attendance responses are visible right there.",
  },
  "home.sections.recurrence.title": { ja: "繰り返しタスク", en: "Recurring tasks" },
  "home.sections.recurrence.body": {
    ja: "毎日・毎週・毎月の繰り返しを設定すると、完了時に次のタスクが自動で作られます。担当・ラベル・チェックリストも引き継ぎます。",
    en: "Set daily, weekly, or monthly recurrence and the next task is created automatically when you complete one. Assignees, labels, and checklists carry over.",
  },
  "home.sections.collab.title": {
    ja: "コメント・チェックリスト・横断検索",
    en: "Comments, checklists, and search",
  },
  "home.sections.collab.body": {
    ja: "タスクや決定事項にコメントとリアクション、手順のチェックリストを付けられます。⌘K でグループをまたいで検索できます。",
    en: "Add comments, reactions, and step checklists to tasks and decisions. Search across groups with ⌘K.",
  },
  "home.sections.templates.title": {
    ja: "テンプレートと自動化",
    en: "Templates and automation",
  },
  "home.sections.templates.body": {
    ja: "よく使う入力内容をテンプレート化し、タスク作成や状態変更に合わせて優先度・ラベル・担当を自動設定できます。",
    en: "Turn frequently used input into templates, and automatically set priority, labels, and assignees on task creation or status changes.",
  },
  "home.sections.digest.title": { ja: "メールダイジェスト", en: "Email digest" },
  "home.sections.digest.body": {
    ja: "期限が近いタスク、7日以内のイベント、新しい決定事項を毎朝まとめてメールで受け取れます。テスト送信もできます。",
    en: "Get due-soon tasks, events within 7 days, and new decisions in a single morning email. You can also send a test.",
  },
  "home.sections.decisions.title": { ja: "決定事項", en: "Decisions" },
  "home.sections.decisions.body": {
    ja: "決めたことを時系列で残し、ピン留めして全員で共有します。",
    en: "Record what was decided in chronological order, pin it, and share it with everyone.",
  },
  "home.sections.attendance.title": { ja: "出欠", en: "Attendance" },
  "home.sections.attendance.body": {
    ja: "イベントを作ると、メンバーが「出席 / 欠席 / 未定」で回答します。集計は自動です。",
    en: "Create an event and members answer yes / no / maybe. Tallying is automatic.",
  },
  "home.sections.logs.title": { ja: "議事録", en: "Meeting notes" },
  "home.sections.logs.body": {
    ja: "アプリ内で議事録を作成・共有できます。AI が本文から決定事項・タスクの候補を抽出し、確認してから登録できます。",
    en: "Create and share meeting notes in the app. AI extracts decision and task candidates from the text, and you register them after reviewing.",
  },
  "home.sections.files.title": { ja: "ファイル", en: "Files" },
  "home.sections.files.body": {
    ja: "共有ファイルをアップロードし、ラベルを付けて整理します。ラベル付けは AI の候補から人間が確定できます。",
    en: "Upload shared files and organize them with labels. Humans confirm AI label suggestions.",
  },
  "home.sections.survey.title": { ja: "アンケート分析", en: "Survey analysis" },
  "home.sections.survey.body": {
    ja: "CSV/TSV や Tally の回答を取り込むと、列のラベルを自動で推定します。条件を変えながら集計でき、結果はまとめとして保存できます。",
    en: "Import CSV/TSV or Tally responses and column labels are estimated automatically. Change filters to recalculate the tallies, and save a result as a summary.",
  },
  "home.sections.gwm.title": { ja: "go-with-me 検索", en: "go-with-me search" },
  "home.sections.gwm.body": {
    ja: "グループのファイル本文を横断で検索し、関連する抜粋を markdown でコピーできます。",
    en: "Search across file contents in a group and copy relevant excerpts as markdown.",
  },
  "home.sections.history.title": { ja: "履歴とロールバック", en: "History and rollback" },
  "home.sections.history.body": {
    ja: "すべての操作は履歴に残ります。グループの管理メンバーは、誤った操作を1操作ずつロールバックできます。",
    en: "Every action is recorded in history. The group's managing members can roll back mistakes one operation at a time.",
  },
  "home.sections.notifications.title": { ja: "通知", en: "Notifications" },
  "home.sections.notifications.body": {
    ja: "タスクの期限や担当の変更は、アプリ内通知で受け取れます。ブラウザ通知 (Web Push) にも対応しています。",
    en: "Get task due dates and assignee changes as in-app notifications. Browser notifications (Web Push) are also supported.",
  },

  "demo.clickAdvance": {
    ja: "デモ: カードをクリックすると状態が進みます",
    en: "Demo: click a card to advance its status",
  },
  "demo.clickNext": { ja: "クリックで次の状態へ", en: "Click to advance" },
  "demo.pinned": { ja: "ピン留め中", en: "Pinned" },
  "demo.pin": { ja: "ピン留め", en: "Pin" },
  "demo.attendanceYes": { ja: "出席 {count}人", en: "Going {count}" },
  "demo.attendanceNo": { ja: "欠席 {count}人", en: "Not going {count}" },
  "demo.attendanceMaybe": { ja: "未定 {count}人", en: "Maybe {count}" },
  "demo.yourAnswer": { ja: "あなたの回答:", en: "Your answer:" },
  "demo.yes": { ja: "出席", en: "Going" },
  "demo.no": { ja: "欠席", en: "Not going" },
  "demo.maybe": { ja: "未定", en: "Maybe" },
  "demo.all": { ja: "すべて", en: "All" },
  "demo.noFiles": { ja: "このラベルのファイルはありません", en: "No files with this label" },
  "demo.copied": { ja: "コピーしました", en: "Copied" },
  "demo.copyMarkdown": { ja: "マークダウンをコピー", en: "Copy markdown" },
  "demo.createTask": { ja: "タスクを作成する (例)", en: "Create a task (example)" },
  "demo.undo": { ja: "1つ戻す", en: "Undo one" },
  "demo.rollbackNote": {
    ja: "ロールバックも新しい操作として履歴に残ります (実物と同じ挙動)",
    en: "Rollbacks are also recorded as new history entries (same as the real app)",
  },
  "demo.notifications": { ja: "通知", en: "Notifications" },
  "demo.triggerChange": { ja: "変更を起こす (例)", en: "Trigger a change (example)" },
  "demo.markAllRead": { ja: "すべて既読", en: "Mark all read" },
  "demo.noNotifications": { ja: "通知はありません", en: "No notifications" },

  "task.status.todo": { ja: "予定", en: "To do" },
  "task.status.doing": { ja: "進行中", en: "In progress" },
  "task.status.done": { ja: "完了", en: "Done" },
  "task.priority.high": { ja: "高", en: "High" },
  "task.priority.medium": { ja: "中", en: "Medium" },
  "task.priority.low": { ja: "低", en: "Low" },

  "pricing.title": { ja: "無料β", en: "Free beta" },
  "pricing.intro": {
    ja: "{product} は現在、無料βとして公開しています。2027年12月までの間、 すべての機能を無料でご利用いただけます。",
    en: "{product} is currently available as a free beta. All features are free to use until December 2027.",
  },
  "pricing.facts.period.label": { ja: "期間", en: "Period" },
  "pricing.facts.period.value": { ja: "2027年12月まで", en: "Until December 2027" },
  "pricing.facts.period.body": { ja: "期間中は、すべて無料で利用できます。", en: "Everything is free during this period." },
  "pricing.facts.slots.label": { ja: "登録", en: "Sign-up" },
  "pricing.facts.slots.value": { ja: "自由登録", en: "Open to everyone" },
  "pricing.facts.slots.body": {
    ja: "組織数の上限なく、メールアドレスだけで登録してすぐに始められます。",
    en: "No cap on the number of organizations — sign up with just your email address and start right away.",
  },
  "pricing.facts.features.label": { ja: "機能", en: "Features" },
  "pricing.facts.features.value": { ja: "全機能", en: "All features" },
  "pricing.facts.features.body": {
    ja: "ボード、決定事項、出欠、議事録、カレンダー、繰り返しタスク、横断検索、メールダイジェスト、Web Push などを利用できます。",
    en: "Use boards, decisions, attendance, meeting notes, the calendar, recurring tasks, cross-group search, email digest, Web Push, and more.",
  },
  "pricing.officialTitle": { ja: "正式版について", en: "About the general release" },
  "pricing.officialBody": {
    ja: "正式版は2027年12月以降に提供予定です。β期間中は、すべての機能を無料のまま運営します。",
    en: "The general release is planned for December 2027 or later. All features remain free throughout the beta period.",
  },
  "pricing.joinTitle": { ja: "無料βに参加する", en: "Join the free beta" },
  "pricing.joinBody": {
    ja: "登録はこのページからそのまま行えます。参加前のご相談は、メールまたは X の DM でも受け付けています。",
    en: "You can sign up right from this page. If you'd like to talk before joining, you can also reach us by email or X DM.",
  },
  "pricing.contactEmail": { ja: "メールで相談", en: "Email us" },
  "pricing.contactX": { ja: "X の DM", en: "X DM" },
  "pricing.ctaSignup": { ja: "登録する", en: "Sign up" },
  "pricing.ctaNote": {
    ja: "無料β期間中はすべての機能を無料で利用できます。登録はメールアドレスだけで完了します。",
    en: "All features are free during the beta. Sign up with just your email address.",
  },

  "docs.title": { ja: "使い方", en: "Guide" },
  "docs.intro": {
    ja: "{product} の最新機能をまとめました。カレンダー、繰り返しタスク、テンプレート、自動化、 メールダイジェスト、横断検索まで、画面ごとの使い方を説明します。",
    en: "A guide to {product}'s latest features, with screen-by-screen instructions for the calendar, recurring tasks, templates, automation, email digest, and cross-group search.",
  },
  "docs.toc": { ja: "目次", en: "Contents" },

  "border.title": { ja: "線の意味", en: "What the lines mean" },
  "border.strong": {
    ja: "太罫 — カードや表の骨格",
    en: "Heavy rule — the skeleton of a card or table",
  },
  "border.line": { ja: "細罫 — 行と行のあいだ", en: "Hairline — between rows" },
  "border.faint": { ja: "淡罫 — 入れ子の面", en: "Faint rule — a nested surface" },
  "border.limit": {
    ja: "点罫 — ここから先は変えられません",
    en: "Dashed — read only beyond this point",
  },
  "border.draft": {
    ja: "破罫 — 承認待ち、下書き",
    en: "Dotted — pending approval, draft",
  },

  "docs.board.title": { ja: "ボードとタスク", en: "Board and tasks" },
  "docs.board.summary": {
    ja: "タスクは「予定 / 進行中 / 完了」の3列で管理します。カードはどこを掴んでもドラッグで移動でき、変更はリアルタイムで全員に届きます。",
    en: "Tasks are managed in three columns: To do / In progress / Done. Drag a card from anywhere to move it, and changes reach everyone in real time.",
  },
  "docs.board.p1": {
    ja: "カードは掴んだ場所を問わず動かせます。カードを外へ引き出すと持ち上がり、列の色が変わります。離すとその列へ移り、Esc で取り消せます。",
    en: "Cards move no matter where you grab them. Pull a card out and it lifts and the column changes color. Release to move it there, or press Esc to cancel.",
  },
  "docs.board.p2": {
    ja: "カードの中の文字はそのまま選んでコピーできます (カードの中でドラッグすると範囲選択)。選んだだけで詳細が開くことはありません。",
    en: "You can select and copy text in a card as-is (dragging inside the card selects text). Selecting alone never opens the details.",
  },
  "docs.board.p3": {
    ja: "担当は個人に加えて「全員」「運営」「管理メンバー」「メンバー」のワイルドカードで指定できます。「まとめて担当」を開いて選び、あとから参加した人にも自動で適用できます。",
    en: "Assignees can be individuals or wildcards: Everyone, Operations, Managers, or Members. Open Group assignees to choose one; people who join later are included automatically.",
  },
  "docs.board.p4": {
    ja: "期限は JST の日時で保存します。期限切れには「期限切れ」と表示し、当日はカレンダーで強調表示します。",
    en: "Due dates are stored as JST date-times. Overdue items are labeled Overdue, and today is highlighted in the calendar.",
  },
  "docs.board.p5": {
    ja: "優先度 (高 / 中 / 低) とラベルで整理できます。",
    en: "Organize with priority (High / Medium / Low) and labels.",
  },
  "docs.board.p6": {
    ja: "ボード上部の絞り込みで、検索語・担当・優先度・ラベル・期限切れを組み合わせられます。ファイルも検索語・ラベル・アップロード者で絞り込めます。",
    en: "Use the filters at the top of the board to combine search terms, assignees, priorities, labels, and overdue status. Files can be filtered by search term, label, and uploader.",
  },
  "docs.board.link": { ja: "グループのボード", en: "Group board" },

  "docs.calendar.title": { ja: "カレンダー / タイムライン", en: "Calendar / Timeline" },
  "docs.calendar.summary": {
    ja: "グループのイベントと期限タスクを月グリッドとタイムラインで確認できます。月を移動しても予定はそのまま取得されます。",
    en: "See group events and due tasks in a month grid and timeline. Events stay available as you move between months.",
  },
  "docs.calendar.p1": {
    ja: "月表示では、日付をクリックするとその日の予定が下に表示されます。",
    en: "In month view, click a date to show that day's events below.",
  },
  "docs.calendar.p2": {
    ja: "タイムライン表示では、期間内の予定を日付順に並べます。",
    en: "Timeline view lists events in the period by date.",
  },
  "docs.calendar.p3": {
    ja: "イベントは出欠の回答状況 (参加人数・未回答) も表示します。",
    en: "Events also show attendance responses (number going and not yet answered).",
  },
  "docs.calendar.p4": {
    ja: "タスクをクリックするとボードの詳細が開きます。",
    en: "Click a task to open its details on the board.",
  },
  "docs.calendar.link": { ja: "カレンダーを開く", en: "Open calendar" },

  "docs.recurrence.title": { ja: "繰り返しタスク", en: "Recurring tasks" },
  "docs.recurrence.summary": {
    ja: "毎日・毎週・毎月の繰り返しを設定できます。完了にすると、期限を基準に次のタスクが自動で作られます。",
    en: "Set daily, weekly, or monthly recurrence. When you complete a task, the next one is created automatically based on its due date.",
  },
  "docs.recurrence.p1": {
    ja: "タスクの追加・編集画面で「繰り返し」を選び、必要なら終了日を指定します。",
    en: "Choose Repeat in the task add/edit screen and optionally set an end date.",
  },
  "docs.recurrence.p2": {
    ja: "次回の期限は元の期限から計算します。月末 (31日など) は翌月の末日に丸めます。",
    en: "The next due date is calculated from the original due date. Month-end dates (such as the 31st) round to the last day of the next month.",
  },
  "docs.recurrence.p3": {
    ja: "次回タスクには担当・ラベル・チェックリスト (未完了) が引き継がれます。",
    en: "The next task carries over assignees, labels, and incomplete checklist items.",
  },
  "docs.recurrence.p4": {
    ja: "同じシリーズ・同じ期限のタスクは二重に作られません。",
    en: "Tasks in the same series with the same due date are not created twice.",
  },
  "docs.recurrence.link": { ja: "ボードで試す", en: "Try it on the board" },

  "docs.comments.title": { ja: "コメントとメンション", en: "Comments and mentions" },
  "docs.comments.summary": {
    ja: "タスク・決定事項・議事録・ファイルにコメントできます。@表示名 でメンションすると相手に通知が届きます。",
    en: "Comment on tasks, decisions, meeting notes, and files. Mention someone with @display name to notify them.",
  },
  "docs.comments.p1": { ja: "コメントにはリアクションを付けられます。", en: "You can add reactions to comments." },
  "docs.comments.p2": {
    ja: "自分のコメントは編集・削除できます。他人のコメント削除は管理者権限が必要です。",
    en: "You can edit and delete your own comments. Deleting someone else's comment requires admin permission.",
  },
  "docs.comments.p3": {
    ja: "メンションはサーバー側でグループメンバーに解決されます。",
    en: "Mentions are resolved to group members on the server.",
  },

  "docs.checklist.title": { ja: "チェックリスト", en: "Checklists" },
  "docs.checklist.summary": {
    ja: "タスクの詳細で手順を分解できます。ボードのカードには進捗 (完了数 / 全体) が表示されます。",
    en: "Break steps down in the task details. Board cards show progress (completed / total).",
  },
  "docs.checklist.p1": { ja: "項目は追加・完了・削除できます。", en: "Add, complete, and delete items." },
  "docs.checklist.p2": {
    ja: "繰り返しタスクの次回分には、チェックリストが未完了状態でコピーされます。",
    en: "For recurring tasks, the checklist is copied to the next task in an incomplete state.",
  },

  "docs.dependencies.title": { ja: "依存関係", en: "Dependencies" },
  "docs.dependencies.summary": {
    ja: "タスク詳細の「依存」で、待っているタスク (ブロック元) を追加できます。ボードのカードには未完了の依存件数が「待ち N」で出ます。",
    en: "In the task details, add the tasks you are waiting on (blockers) under Dependencies. Board cards show the number of incomplete blockers as \"Waiting N\".",
  },
  "docs.dependencies.p1": {
    ja: "依存は表示と警告のみで、未完了の依存があってもステータスは移動できます。",
    en: "Dependencies are informational and produce warnings; you can still move the status even with incomplete blockers.",
  },
  "docs.dependencies.p2": {
    ja: "自分自身への依存と、依存関係が循環する追加は拒否されます。",
    en: "Depending on yourself and adding dependencies that create a cycle are rejected.",
  },
  "docs.dependencies.p3": {
    ja: "依存先のタスク名をクリックすると、そのタスクの詳細が開きます。",
    en: "Click a blocking task's name to open its details.",
  },

  "docs.search.title": { ja: "横断検索 (⌘K / Ctrl+K)", en: "Cross-group search (⌘K / Ctrl+K)" },
  "docs.search.summary": {
    ja: "閲覧できるグループを対象に、タスク・決定事項・議事録・ファイル・イベントを横断検索できます。",
    en: "Search tasks, decisions, meeting notes, files, and events across the groups you can view.",
  },
  "docs.search.p1": {
    ja: "⌘K (Windows は Ctrl+K) で検索パレットを開きます。",
    en: "Open the search palette with ⌘K (Ctrl+K on Windows).",
  },
  "docs.search.p2": { ja: "検索結果から各画面へ直接移動できます。", en: "Jump directly to each screen from the results." },
  "docs.search.p3": {
    ja: "権限のないグループの内容は結果に出ません。",
    en: "Content from groups you cannot access does not appear in results.",
  },

  "docs.templates.title": { ja: "テンプレート", en: "Templates" },
  "docs.templates.summary": {
    ja: "タスク・議事録の入力内容をグループのテンプレートとして保存し、次の入力で再利用できます。",
    en: "Save input for tasks and meeting notes as group templates and reuse them the next time.",
  },
  "docs.templates.p1": {
    ja: "追加フォーム上部の「テンプレート」から選ぶと内容が流し込まれます。",
    en: "Choose from Templates above the add form to fill in the content.",
  },
  "docs.templates.p2": {
    ja: "「現在の内容を保存」で今の入力をテンプレート化できます。",
    en: "Save current content turns the current input into a template.",
  },
  "docs.templates.p3": {
    ja: "タスクのテンプレートは期限の時刻だけを保持し、日付は適用した日にします。",
    en: "Task templates keep only the due time; the date is set to the day you apply the template.",
  },
  "docs.templates.p4": { ja: "設定タブで一覧・削除ができます。", en: "List and delete them in the Settings tab." },
  "docs.templates.link": { ja: "グループ設定", en: "Group settings" },

  "docs.automation.title": { ja: "自動化ルール", en: "Automation rules" },
  "docs.automation.summary": {
    ja: "タスクの作成や状態変更をきっかけに、優先度・ラベル・担当を自動で設定します。グループの管理者が設定します。",
    en: "Automatically set priority, labels, and assignees when a task is created or changes status. Configured by group admins.",
  },
  "docs.automation.p1": {
    ja: "きっかけ: タスク作成時 / 指定した状態に変わったとき。",
    en: "Trigger: when a task is created / when it changes to a specified status.",
  },
  "docs.automation.p2": {
    ja: "条件: ラベル・担当・優先度。複数指定はすべて満たすときだけ動きます (未指定は常に一致)。",
    en: "Conditions: label, assignee, priority. Multiple conditions must all match (unspecified conditions always match).",
  },
  "docs.automation.p3": {
    ja: "アクション: 優先度の変更、ラベルの追加、担当の追加。",
    en: "Actions: change priority, add a label, add an assignee.",
  },
  "docs.automation.p4": {
    ja: "ルールは上から順に評価し、同じ項目を複数のルールが設定したら下のルールが優先されます。",
    en: "Rules are evaluated from top to bottom; if several rules set the same field, the lower rule wins.",
  },
  "docs.automation.p5": {
    ja: "状態そのものは自動化から変更しません (無限ループ防止)。",
    en: "Automation does not change the status itself (to prevent loops).",
  },
  "docs.automation.p6": {
    ja: "設定タブの「自動化」で有効・無効の切り替えと並べ替えができます。",
    en: "Enable, disable, and reorder rules under Automation in the Settings tab.",
  },
  "docs.automation.link": { ja: "グループ設定", en: "Group settings" },

  "docs.digest.title": { ja: "メールダイジェスト", en: "Email digest" },
  "docs.digest.summary": {
    ja: "期限が近いタスク、7日以内のイベント (出欠未回答)、新しい決定事項をまとめてメールで受け取れます。",
    en: "Receive due-soon tasks, events within 7 days (not yet answered), and new decisions together by email.",
  },
  "docs.digest.p1": {
    ja: "マイ設定の「メールダイジェスト」で毎日 / 毎週 / オフと配信時刻・曜日を選びます。",
    en: "In Personal settings → Email digest, choose daily / weekly / off plus the delivery time and weekday.",
  },
  "docs.digest.p2": {
    ja: "「テスト送信」で今すぐ自分宛に確認メールを送れます。",
    en: "Send test sends a confirmation email to yourself right away.",
  },
  "docs.digest.p3": {
    ja: "メールが届かない場合は、迷惑メールフォルダもご確認ください。",
    en: "If the email does not arrive, please also check your spam folder.",
  },
  "docs.digest.link": { ja: "マイ設定", en: "Personal settings" },

  "docs.decisions-logs.title": { ja: "決定事項と議事録", en: "Decisions and meeting notes" },
  "docs.decisions-logs.summary": {
    ja: "決定事項はピン留めして時系列で共有します。議事録はアプリ内で作成・共有し、AI が本文から決定事項・タスクの候補を抽出します (登録前に人が確認します)。",
    en: "Pin decisions and share them in chronological order. Meeting notes are created and shared in the app; AI extracts decision and task candidates from the text (a person confirms before registering).",
  },
  "docs.decisions-logs.p1": { ja: "決定事項にはラベルを付けられます。", en: "Decisions can have labels." },
  "docs.decisions-logs.p2": { ja: "議事録はイベントと紐付けられます。", en: "Meeting notes can be linked to events." },
  "docs.decisions-logs.p3": {
    ja: "どちらもコメントとリアクションに対応します。",
    en: "Both support comments and reactions.",
  },
  "docs.decisions-logs.p4": {
    ja: "決定事項を削除できるのは、作成者本人と、グループを管理できるメンバーです。削除した記録は履歴に残ります。",
    en: "A decision can be deleted by its creator or by members who can manage the group. Deletion is kept in the history.",
  },

  "docs.events.title": { ja: "出欠とカレンダー", en: "Attendance and calendar" },
  "docs.events.summary": {
    ja: "イベントを作成して出欠 (yes / no / maybe) を集計します。",
    en: "Create events and tally attendance (yes / no / maybe).",
  },
  "docs.events.p1": {
    ja: "回答状況はイベント一覧とカレンダーに表示されます。",
    en: "Responses appear in the event list and calendar.",
  },
  "docs.events.p2": {
    ja: "イベントの作成・編集は、グループで編集権限のあるメンバーができます。",
    en: "Members with the group's edit permission can create and edit events.",
  },

  "docs.files.title": { ja: "ファイルと go-with-me", en: "Files and go-with-me" },
  "docs.files.summary": {
    ja: "ファイルをアップロードしてラベルで整理します。go-with-me はグループのファイル本文を横断検索します。",
    en: "Upload files and organize them with labels. go-with-me searches across file contents in a group.",
  },
  "docs.files.p1": {
    ja: "アップロード上限はファイル 25MB、LINE 履歴 5MB、議事録 1MB です。",
    en: "Upload limits are 25 MB for files, 5 MB for LINE history, and 1 MB for meeting notes.",
  },
  "docs.files.p2": {
    ja: "ラベルは AI の候補から選べます (AI をオフにすると手動のみ)。",
    en: "Choose labels from AI suggestions (manual only when AI is off).",
  },
  "docs.files.p3": {
    ja: "go-with-me は関連する抜粋を markdown でコピーできます。",
    en: "go-with-me lets you copy relevant excerpts as markdown.",
  },

  "docs.survey.title": { ja: "アンケート分析", en: "Survey analysis" },
  "docs.survey.summary": {
    ja: "CSV/TSV ファイルや Tally の回答を取り込んで、グラフで集計・分析できます。",
    en: "Import CSV/TSV files or Tally responses and tally them with charts.",
  },
  "docs.survey.p1": {
    ja: "グループのアンケート一覧から、CSV/TSV ファイルのアップロード (5MB まで) または Tally 連携済みフォームの回答取り込みで登録します。",
    en: "Register from the group's survey list by uploading a CSV/TSV file (up to 5 MB) or importing responses from a connected Tally form.",
  },
  "docs.survey.p2": {
    ja: "取り込むと各列の役割 (日付・カテゴリ・数値・複数選択・フリーテキストなど) が自動で推定され、欠損・重複・型ゆれも検出されます。役割は手動で変更できます。",
    en: "On import, each column's role (date, category, number, multi-select, free text, etc.) is estimated automatically, and missing values, duplicates, and format mismatches are detected. Roles can be changed manually.",
  },
  "docs.survey.p3": {
    ja: "カテゴリの絞り込み・数値の範囲・期間・短すぎる回答の除外といった条件を変えながら集計を試せます。",
    en: "Try different tallies by changing filters such as category, numeric range, period, and excluding too-short responses.",
  },
  "docs.survey.p4": {
    ja: "結果はまとめとして保存でき、レポートを PDF で出力できます。取り込みとまとめの保存は編集権限のあるメンバー、削除は管理権限のあるメンバーができます。",
    en: "Results can be saved as summaries and exported as a PDF report. Importing and saving summaries are for members who can edit; only members who can manage can delete.",
  },

  "docs.permissions.title": { ja: "権限とグループ", en: "Permissions and groups" },
  "docs.permissions.summary": {
    ja: "登録した人は誰でも 1 ユーザーとして始められ、権限はグループごとの段階 (閲覧のみ / 編集可 / 管理可) だけで決まります。",
    en: "Anyone who signs up starts as a single user. Permissions come only from the level within each group (View only / Can edit / Can manage).",
  },
  "docs.permissions.p1": {
    ja: "新規登録はメールの認証コードだけ。グループが 0 件の状態から、グループを作るか招待コードで参加して始めます。",
    en: "Sign-up needs only an email code. Start from zero groups by creating one or joining with an invite code.",
  },
  "docs.permissions.p2": {
    ja: "グループがそのままワークスペースです。複数のグループに参加でき、ホームのグループ一覧から切り替えます。",
    en: "A group is the workspace itself. Join as many groups as you need and switch from the group list on Home.",
  },
  "docs.permissions.p3": {
    ja: "グループの管理ができる人は、設定から招待コードの再発行・メンバーの段階変更・参加の承認と却下ができます。",
    en: "People who can manage a group can reissue the invite code, change member levels, and approve or reject joins from Settings.",
  },
  "docs.permissions.p4": {
    ja: "参加は承認制です。招待コードで参加すると承認待ちになり、グループの管理者が承認すると中身を利用できます。",
    en: "Joining requires approval. An invite code puts you in the waiting list; a group manager approves before you can open it.",
  },
  "docs.permissions.p5": {
    ja: "アカウントはメール認証が完了すれば使えます。グループ未所属でもホーム・グループ・設定・連携は開けます。",
    en: "An account works once email verification is complete. Home, Groups, Settings and Integrations are available even with zero groups.",
  },
  "docs.permissions.p6": {
    ja: "お知らせの投稿と全ユーザーへの配信はオーナー (運営) だけが行えます。閲覧は誰でもできます。",
    en: "Only the owner (operator) can post announcements and broadcast them to everyone; everyone can read them.",
  },
  "docs.permissions.link": { ja: "設定", en: "Settings" },

  "docs.history.title": { ja: "履歴とロールバック", en: "History and rollback" },
  "docs.history.summary": {
    ja: "すべての変更は監査ログに残ります。グループの管理メンバーは、履歴から誤った操作を1件ずつ戻せます。",
    en: "Every change is recorded in the audit log. A group's managing members can undo mistaken operations one at a time from history.",
  },
  "docs.history.p1": {
    ja: "作成・更新・削除・ロールバックが記録されます。",
    en: "Creates, updates, deletes, and rollbacks are recorded.",
  },
  "docs.history.p2": {
    ja: "コメント・チェックリスト・テンプレート・自動化も記録対象です。",
    en: "Comments, checklists, templates, and automation are also recorded.",
  },

  "docs.notifications.title": { ja: "通知と Web Push", en: "Notifications and Web Push" },
  "docs.notifications.summary": {
    ja: "担当・期限・メンション・繰り返しの次回作成などをアプリ内通知で受け取ります。ブラウザ通知も利用できます。",
    en: "Receive in-app notifications for assignments, due dates, mentions, and next recurring tasks. Browser notifications are also available.",
  },
  "docs.notifications.p1": {
    ja: "ヘッダーのベルから通知一覧を開きます。",
    en: "Open the notification list from the bell in the header.",
  },
  "docs.notifications.p2": {
    ja: "ブラウザ通知が有効な環境では、Web Push でも通知が届きます。",
    en: "Where browser notifications are enabled, notifications are also delivered via Web Push.",
  },
  "docs.notifications.p3": {
    ja: "期限に関する通知は通知一覧を開いたときに生成されます。",
    en: "Due-date notifications are generated when you open the notification list.",
  },

  "docs.integrations.title": { ja: "外部連携", en: "Integrations" },
  "docs.integrations.summary": {
    ja: "Tally アンケートと外部 LLM 操作 API (MCP) に対応しています。",
    en: "Supports Tally surveys and the external LLM operations API (MCP).",
  },
  "docs.integrations.p1": {
    ja: "連携タブから各サービスとの接続を追加できます。",
    en: "Add connections to each service from the integrations tab.",
  },
  "docs.integrations.p2": {
    ja: "Tally 連携と外部 LLM 操作 API は、運営側で有効化されている場合に利用できます。",
    en: "Tally integration and the external LLM operations API are available when enabled by the operator.",
  },
  "docs.integrations.p3": {
    ja: "外部 LLM 操作 API は連携タブで発行した API トークンを使います。",
    en: "The external LLM operations API uses the API token issued from the Integrations tab.",
  },
  "docs.integrations.p4": {
    ja: "連携タブの「カレンダー購読 (iCal)」では、自分が参加しているグループの予定を外部カレンダーへ同期する購読 URL を発行できます。発行した URL はその場で一度だけ表示され、URL を知っている人は予定を見られるため、扱いには注意してください。",
    en: "From 'Calendar subscription (iCal)' on the Integrations tab you can issue a subscription URL that syncs your events to an external calendar. The URL is shown only once at issue time, and anyone who knows it can see your events, so handle it with care.",
  },
  "docs.integrations.p5": {
    ja: "Google カレンダーでは「URL で追加」に購読 URL を貼り付けるだけで同期されます。購読を再生成・無効化すると、以前の URL は使えなくなります。",
    en: "In Google Calendar, just paste the subscription URL into 'Add from URL' to sync. Regenerating or disabling the subscription makes the previous URL unusable.",
  },

  "docs.org.title": { ja: "グループとメンバー", en: "Groups and members" },
  "docs.org.summary": {
    ja: "グループはチームのワークスペースです。招待コードでメンバーを集め、段階 (閲覧 / 編集 / 管理) で権限を分けられます。",
    en: "A group is a team workspace. Gather members with an invite code and separate permissions by level (view only / can edit / can manage).",
  },
  "docs.org.p1": {
    ja: "グループの作成はホームの「グループを作成」から行います。作成すると自動でそのグループの管理権限が付きます。",
    en: "Create a group from 'Create a group' on Home. You automatically get permission to manage the group you create.",
  },
  "docs.org.p2": {
    ja: "メンバーの参加はグループの招待コードだけで行います。コードはグループ設定 (管理権限) で表示・再発行できます。",
    en: "Members join with the group's invite code only. The code can be viewed and regenerated in group settings (only for members who can manage the group).",
  },
  "docs.org.p3": {
    ja: "コードで参加すると「承認待ち」になり、グループの管理者が承認すると「参加中」になって中身を利用できます。",
    en: "Joining with a code puts you on the approval waitlist. A group admin approves you and you can then use the group.",
  },
  "docs.org.p4": {
    ja: "権限はグループごとに「閲覧のみ」「編集可」「管理可」の 3 段階です。管理可の人だけがメンバーの承認・招待コードの発行・設定変更を行えます。",
    en: "Permissions are per group, in three levels: view only / can edit / can manage. Only those who can manage a group can approve members, issue invite codes, and change settings.",
  },
  "docs.org.link": { ja: "グループ設定", en: "Group settings" },

  // 退会 (アカウント削除) ダイアログ。ログイン後の画面でも locale 設定を反映する。
  "withdraw.dialogTitle": { ja: "アカウントを削除しますか?", en: "Delete your account?" },
  "withdraw.intro": {
    ja: "確認のため、自分のメールアドレスを入力してください。この操作は取り消せません。",
    en: "Enter your email address to confirm. This action cannot be undone.",
  },
  "withdraw.emailLabel": { ja: "メールアドレス", en: "Email address" },
  "withdraw.emailMismatch": { ja: "メールアドレスが一致しません", en: "The email address does not match" },
  "withdraw.dataDeletionLabel": { ja: "退会後のデータの扱い", en: "What happens to your data after you leave" },
  "withdraw.modeKeep": { ja: "コンテンツを残す", en: "Keep my content" },
  "withdraw.modeKeepDesc": {
    ja: "タスクやファイルなど、自分が関わったコンテンツはそのまま残ります。名前は「退会したユーザー」になります。",
    en: "Content you were involved in, such as tasks and files, stays as is. Your name becomes \"withdrawn user\".",
  },
  "withdraw.modeDeleteOwn": { ja: "自分が作成したコンテンツを削除", en: "Delete content I created" },
  "withdraw.modeDeleteOwnDesc": {
    ja: "自分が作成したタスク・ファイル 등을削除します。他人が作成したコンテンツは残ります。自分だけのグループはグループごと削除されます。",
    en: "Deletes tasks, files, and other content you created. Content created by others is kept. Groups where you are the only member are deleted entirely.",
  },
  "withdraw.modeDeleteGroups": { ja: "自分が唯一の管理者のグループをグループ全体削除", en: "Delete groups where I am the only admin" },
  "withdraw.modeDeleteGroupsDesc": {
    ja: "他のメンバーや他人が作成したコンテンツも含めて、グループごと削除されます。取り消しできません。",
    en: "Groups where you are the only admin are deleted entirely, including content created by other members. This cannot be undone.",
  },
  "withdraw.modeDeleteGroupsWarning": {
    ja: "警告: この選択では他のメンバーのデータも消え、元に戻せません。",
    en: "Warning: this also deletes other members' data and cannot be undone.",
  },
  "withdraw.confirmGroups": {
    ja: "グループ全体が削除されることを理解しました",
    en: "I understand that entire groups will be deleted",
  },
  "withdraw.soleAdminWarning": {
    ja: "警告: 次のグループではあなたが唯一の管理者です。退会すると管理者がいなくなります: {groups}",
    en: "Warning: you are the only admin of these groups, and leaving will leave them without an admin: {groups}",
  },
  "withdraw.adminNote": {
    ja: "管理者がいなくなるグループがある場合は、退会前に別のメンバーを管理者に追加してください。",
    en: "If any group would be left without an admin, please add another admin before leaving.",
  },
  "withdraw.auditNote": {
    ja: "監査ログは完全性のため残ります。",
    en: "Audit logs are kept for integrity.",
  },
  "withdraw.cancel": { ja: "キャンセル", en: "Cancel" },
  "withdraw.submit": { ja: "アカウントを削除", en: "Delete account" },

  "legal.established": { ja: "{date} 制定", en: "Established {date}" },
  "legal.terms.title": { ja: "利用規約", en: "Terms of service" },
  "legal.terms.s0h": { ja: "第1条 (適用)", en: "Article 1 (Scope)" },
  "legal.terms.s0b": {
    ja: "本規約は、{product} (以下「本サービス」といいます) の利用に関する条件を定めるものです。利用者は、本サービスを利用することで、本規約の全ての条項に同意したものとみなされます。",
    en: "These terms set out the conditions for using {product} (the \"Service\"). By using the Service, you are deemed to agree to all provisions of these terms.",
  },
  "legal.terms.s1h": { ja: "第2条 (利用登録)", en: "Article 2 (Registration)" },
  "legal.terms.s1b": {
    ja: "本サービスの利用には、アカウント登録 (メールアドレスとワンタイムコード認証) が必要です。虚偽の情報を提供した場合、登録を取り消すことがあります。グループへの参加は、各グループの招待コードにより行い、グループの管理メンバーの承認によります。",
    en: "Use of the Service requires account registration (an email address with one-time code verification). We may cancel registrations that provide false information. Joining a group is done via that group's invite code and is subject to approval by the group's managing members.",
  },
  "legal.terms.s2h": { ja: "第3条 (アカウントの管理)", en: "Article 3 (Account management)" },
  "legal.terms.s2b": {
    ja: "利用者は、自己のアカウントの使用について責任を負います。第三者へのアカウントの貸与・譲渡・共用は禁止します。不正利用を発見した場合は、直ちに管理者へ連絡してください。",
    en: "You are responsible for use of your own account. Lending, transferring, or sharing an account with a third party is prohibited. If you discover unauthorized use, contact the administrator immediately.",
  },
  "legal.terms.s3h": { ja: "第4条 (禁止事項)", en: "Article 4 (Prohibited conduct)" },
  "legal.terms.s3b": {
    ja: "本サービスの利用にあたり、以下の行為を禁止します。\n・他の利用者または第三者の権利を侵害する行為\n・法令または公序良俗に反する行為\n・本サービスの運営を妨害する行為\n・本サービスのデータを、所属するグループの用途以外の目的で利用・外部へ公開する行為\n・その他、管理者が不適切と判断する行為",
    en: "The following conduct is prohibited when using the Service.\n・Infringing the rights of other users or third parties\n・Violating laws or public order and morals\n・Interfering with the operation of the Service\n・Using or disclosing Service data outside the purpose of your group\n・Other conduct the administrator deems inappropriate",
  },
  "legal.terms.s4h": { ja: "第5条 (コンテンツの扱い)", en: "Article 5 (Content handling)" },
  "legal.terms.s4b": {
    ja: "利用者が本サービスに登録したタスク、決定事項、ファイル、議事録等のデータについて、グループ内での共有を目的として保存・表示します。データの著作権等の権利は、元の権利者に帰属します。運営者はグループの内容を監視・閲覧せず、各グループのデータの管理はそのグループの管理メンバーが行います。",
    en: "Data you register in the Service, such as tasks, decisions, files, and meeting notes, is stored and displayed for the purpose of sharing within your group. Copyrights and other rights in the data remain with the original rights holders. The operator does not monitor or view group content; each group's data is managed by that group's managing members.",
  },
  "legal.terms.s5h": { ja: "第6条 (サービスの提供・変更・終了)", en: "Article 6 (Provision, changes, and termination)" },
  "legal.terms.s5b": {
    ja: "本サービスは現在無料ベータ版として提供しており、2027年12月末までは全機能を無料で利用できます。その後、有料化または提供内容の変更を行う可能性があります。有料化する場合は、事前に本サービス内で告知します。\n本サービスの提供を終了する場合、登録データのうちタスク・決定事項・イベント・議事録はエクスポートできます。ファイルはエクスポートの対象外です。\n本サービスは予告なく内容を変更、または提供を中断・終了することがあります。これにより生じた損害について、故意または重大な過失がある場合を除き、責任を負いません。",
    en: "The Service is currently provided as a free beta, and all features are available free of charge until the end of December 2027. After that, we may introduce fees or change the scope of the Service. If fees are introduced, we will announce this in advance within the Service.\nIf the Service is terminated, registered data such as tasks, decisions, events, and meeting notes can be exported. Files are not covered by export.\nThe Service may change, suspend, or terminate its content or provision without notice. We are not liable for damages arising from this, except in cases of intent or gross negligence.",
  },
  "legal.terms.s6h": { ja: "第7条 (免責事項)", en: "Article 7 (Disclaimer)" },
  "legal.terms.s6b": {
    ja: "本サービスは現状有姿で提供され、データの完全性・正確性・特定目的への適合性を保証しません。データの重要なものは、利用者自身でバックアップを取ることを推奨します。",
    en: "The Service is provided as-is, and we do not guarantee the completeness, accuracy, or fitness for a particular purpose of data. We recommend that you back up important data yourself.",
  },
  "legal.terms.s7h": { ja: "第8条 (規約の変更)", en: "Article 8 (Changes to these terms)" },
  "legal.terms.s7b": {
    ja: "管理者は、必要に応じて本規約を変更できます。変更後は、本サービス内で告知します。",
    en: "The administrator may change these terms as needed. Changes will be announced within the Service.",
  },
  "legal.terms.s8h": { ja: "第9条 (準拠法)", en: "Article 9 (Governing law)" },
  "legal.terms.s8b": {
    ja: "本規約の準拠法は日本法とします。",
    en: "These terms are governed by the laws of Japan.",
  },

  "legal.privacy.title": { ja: "プライバシーポリシー", en: "Privacy policy" },
  "legal.privacy.s0h": { ja: "1. 収集する情報", en: "1. Information we collect" },
  "legal.privacy.s0b": {
    ja: "本サービスは、アカウント管理とサービス提供のために、以下の情報を収集します。\n・メールアドレス、アカウント表示名 (メールアドレスのローカル部から自動設定)\n・認証関連情報 (セッション、認証プロバイダのアカウント ID)\n・利用者が登録するデータ (タスク、決定事項、イベント・出欠、ファイル、議事録、通知設定など)\n・サービス運用のための技術的情報 (アクセスログ、エラーログ、IPアドレス (不正利用防止のため))\n・プッシュ通知の購読情報 (ブラウザの Web Push 購読)\n・カレンダーフィードの購読トークン\n・Cookie や個人を識別する識別子を用いない集計によるイベント件数などの統計情報",
    en: "The Service collects the following information for account management and service provision.\n・Email address and account display name (set automatically from the local part of the email address)\n・Authentication information (sessions, authentication provider account IDs)\n・Data you register (tasks, decisions, events and attendance, files, meeting notes, notification settings, and more)\n・Technical information for operation (access logs, error logs, IP addresses for preventing unauthorized use)\n・Push notification subscription information (browser Web Push subscriptions)\n・Calendar feed subscription tokens\n・Statistics such as aggregated event counts, collected without cookies or identifiers that identify individuals",
  },
  "legal.privacy.s1h": { ja: "2. 利用目的", en: "2. Purpose of use" },
  "legal.privacy.s1b": {
    ja: "収集した情報は、以下の目的に限定して利用します。\n・ユーザー認証とアカウント管理 (承認、権限管理)\n・グループ内でのデータ共有・リアルタイム同期・通知の提供\n・問い合わせ等への対応\n・サービスの品質向上と不正利用の防止",
    en: "Collected information is used only for the following purposes.\n・User authentication and account management (approval, permission management)\n・Data sharing within groups, real-time sync, and notifications\n・Responding to inquiries\n・Improving service quality and preventing unauthorized use",
  },
  "legal.privacy.s2h": { ja: "3. 運営者によるアクセス", en: "3. Operator access" },
  "legal.privacy.s2b": {
    ja: "私たちはサービスの提供者であり、グループ内のデータ (タスク、ファイル、議事録、アンケート、コメントなど) を閲覧・監視しません。グループのデータはそのグループの承認済みメンバーだけがアクセスでき、変更履歴 (監査ログ) とロールバックも各グループの管理メンバーが管理します。運営者が確認できるのは、運営に必要な以下の最小限の情報だけです。\n・承認・停止などアカウント管理に必要な情報 (承認待ち・停止中アカウントのメールアドレスと表示名)\n・アカウント管理操作の履歴 (誰がいつ承認・停止したか)\n・個人を識別しない集計された利用統計 (週次の登録・利用件数)",
    en: "We are the service provider and do not view or monitor data inside groups (tasks, files, meeting notes, surveys, comments, and so on). Group data is accessible only to that group's approved members, and its change history (audit logs) and rollback are managed by the group's managing members. The operator can only access the minimum information needed to operate the service.\n・Information needed for account management, such as approval and suspension (email addresses and display names of pending or suspended accounts)\n・History of account-management operations (who approved or suspended whom, and when)\n・Aggregated usage statistics that do not identify individuals (weekly registration and usage counts)",
  },
  "legal.privacy.s3h": { ja: "4. 保存と提供先", en: "4. Storage and recipients" },
  "legal.privacy.s3b": {
    ja: "データは本サービスの基盤上に保存され、処理の一部を以下の委託先に委託します。\n・Cloudflare, Inc. (Workers / D1 / R2 / Durable Objects / Workers AI によるホスティング・保存・AI処理)\n・Resend (メール送信)\n・Web Push の購読はブラウザ提供元 (各ブラウザのプッシュサービス) が処理します\nこれらは業務委託に伴う取り扱いであり、利用者の同意なく第三者に個人情報を提供するものではありません。法令に基づく正当な要求を受けた場合を除き、第三者への提供は行いません。",
    en: "Data is stored on the Service's infrastructure, and part of the processing is entrusted to the following subprocessors.\n・Cloudflare, Inc. (hosting, storage, and AI processing via Workers / D1 / R2 / Durable Objects / Workers AI)\n・Resend (email delivery)\n・Web Push subscriptions are processed by the browser vendor's push service\nThis is processing under a service contract and does not constitute providing personal information to a third party. Except in response to a lawful request under applicable law, we do not provide personal information to third parties without your consent.",
  },
  "legal.privacy.s4h": { ja: "5. 外部サービス", en: "5. External services" },
  "legal.privacy.s4b": {
    ja: "本サービスは、以下の目的で外部サービスを利用します。\n・メール送信 (ワンタイムコード、通知メール): メールアドレス (Resend)\n・AI 機能 (ラベル提案・AI検索・議事録からの抽出): 手動で操作したときだけ、Cloudflare Workers AI (@cf/cloudflare/clef-flash) へデータを送信します。ラベル提案ではファイル名と本文の先頭 2000 字、AI検索では検索クエリと本文のチャンク、議事録抽出ではタイトル・日付・本文の一部を送信します。自動で送信することはありません。個人設定で AI の利用をオフにでき、オフのときはキーワード処理のみで動作します。運営者が外部の AI サービスを別途設定している場合は、そちらへ送信されることがあります。\n・広告表示 (公開トップページのみ、運営者が設定した場合): Google AdSense (詳細は「10. 広告 (Google AdSense)」参照)\nこれらの各サービスの定めるプライバシーポリシーが適用されます。",
    en: "The Service uses external services for the following purposes.\n・Email delivery (one-time codes, notification emails): email address (Resend)\n・AI features (label suggestions, AI search, minute extraction): only when you operate them manually, data is sent to Cloudflare Workers AI (@cf/cloudflare/clef-flash). Label suggestions send the file name and the first 2,000 characters of the content; AI search sends the search query and content chunks; minute extraction sends the title, date, and part of the content. Nothing is sent automatically. You can turn off AI use in your personal settings; when off, the features work with keyword processing only. If the operator has configured a separate external AI service, data may be sent to that service instead.\n・Advertising (public top page only, when configured by the operator): Google AdSense (see \"10. Advertising (Google AdSense)\")\nThe privacy policies of each of these services apply.",
  },
  "legal.privacy.s5h": { ja: "6. Cookie と類似技術", en: "6. Cookies and similar technologies" },
  "legal.privacy.s5b": {
    ja: "本サービスは、ログイン状態の保持 (セッション) と招待コードの引き継ぎのためにのみ、必須の Cookie を使用します。トラッキングや広告を目的とした Cookie は本サービス自身は一切使用しません (第三者である Google が広告目的で Cookie を使用する場合については「10. 広告 (Google AdSense)」参照)。サービスの利用状況の集計は、Cookie や個人を識別する識別子を用いずに行います。",
    en: "The Service uses only essential cookies, solely to keep you logged in (session) and to carry over invite codes. The Service itself does not use any cookies for tracking or advertising (for cookies used by the third party Google for advertising, see \"10. Advertising (Google AdSense)\"). Usage statistics are aggregated without cookies or any identifiers that identify individuals.",
  },
  "legal.privacy.s6h": { ja: "7. 保存期間と削除", en: "7. Retention and deletion" },
  "legal.privacy.s6b": {
    ja: "保存期間の目安は次のとおりです。セッションは 30 日間、ワンタイムコードは 5 分間、検索キャッシュは 24 時間保持します。過去のファネル識別子は 30 日後に匿名化し、集計のみを保持します。登録いただいたコンテンツ (タスク・ファイル・議事録など) は、削除されるまで保存します。監査ログはデータの完全性を保つために必要な期間、残ります。\n退会は設定画面からご自身で行えます (メールによる確認を行います)。退会時にご自身のデータをどうするか、次の 3 つから選べます。\n・保持する: 作成したタスク・議事録などの作成物がグループにそのまま残ります\n・自分の作成物のみ削除する\n・自分が唯一の管理者であるグループはグループ全体を削除（他のメンバーの作成物も含む）\nいずれの場合も退会したアカウントは匿名化されます。監査ログは完全性のため削除されずに残ります。",
    en: "Retention periods are as follows. Sessions are kept for 30 days, one-time codes for 5 minutes, and the search cache for 24 hours. Past funnel identifiers are anonymized after 30 days and only aggregates are kept. Content you register (tasks, files, meeting notes, and so on) is retained until deleted. Audit logs remain for as long as needed to preserve data integrity.\nYou can close your account yourself from the settings screen (with confirmation by email). When closing your account, you can choose one of three options for your data.\n・Keep everything: content you created, such as tasks and meeting notes, remains in the group as is\n・Delete only the content you created\n・Groups where you are the only admin are deleted entirely (including content created by other members)\nIn all cases, the withdrawn account is anonymized. Audit logs are not deleted and remain for integrity.",
  },
  "legal.privacy.s7h": { ja: "8. セキュリティ", en: "8. Security" },
  "legal.privacy.s7b": {
    ja: "通信は HTTPS で暗号化され、アクセスは権限によって制御されます。とはいえ、インターネット上でのデータ送受信における完全な安全性を保証するものではありません。",
    en: "Communications are encrypted with HTTPS, and access is controlled by permissions. However, we do not guarantee complete security for data sent and received over the internet.",
  },
  "legal.privacy.s8h": { ja: "9. 変更とお問い合わせ", en: "9. Changes and contact" },
  "legal.privacy.s8b": {
    ja: "本ポリシーは必要に応じて変更し、本ページで告知します。ご質問や、開示・訂正・削除などの権利行使のご依頼は、branchead@zohomail.jp までお願いします。",
    en: "We may change this policy as needed and will announce changes on this page. For questions or to exercise your rights (disclosure, correction, deletion, and so on), contact branchead@zohomail.jp.",
  },
  "legal.privacy.s9h": { ja: "10. 広告 (Google AdSense)", en: "10. Advertising (Google AdSense)" },
  "legal.privacy.s9b": {
    ja: "運営者が Google AdSense を設定している場合、公開トップページ (未ログイン時のランディング) に手動で配置した広告枠だけを表示します。ログイン後の画面や、ログイン・新規登録・エラーなどの画面には広告を一切表示しません。また自動広告・アンカー広告・全画面広告は使用しません。\nGoogle AdSense は第三者 (Google) が提供する広告配信サービスです。広告の表示回数やクリックの計測、およびパーソナライズド広告 (あなたの興味関心に応じた広告) のために、Google が第三者 Cookie を使用することがあります。パーソナライズド広告は、Google の広告設定 (https://adssettings.google.com) で無効化できます。詳しくは Google の広告とプライバシーに関するページ (https://policies.google.com/technologies/ads) をご確認ください。\n広告の設定 (publisher ID や広告枠 ID) が未設定または形式不正の場合は、AdSense のスクリプトを一切読み込まず、広告枠は自社サービスのプロモーション (「PR」と表示) に切り替わります。\nGoogle AdSense には Google のプライバシーポリシー (https://policies.google.com/privacy) および広告に関するポリシー (https://policies.google.com/technologies/ads) が適用されます。",
    en: "When the operator has configured Google AdSense, ads are shown only in the manually placed ad slots on the public top page (the landing page for visitors who are not logged in). No ads are shown on screens after login or on pages such as login, sign-up, or error pages. We do not use auto ads, anchor ads, or full-screen ads.\nGoogle AdSense is an ad delivery service provided by a third party (Google). For measuring ad impressions and clicks and for personalized ads (ads matched to your interests), Google may use third-party cookies. You can turn off personalized ads in Google's ad settings (https://adssettings.google.com). For details, see Google's page about ads and privacy (https://policies.google.com/technologies/ads).\nIf the ad settings (publisher ID or slot IDs) are not configured or are invalid, the AdSense script is not loaded at all, and the ad slot falls back to a promotion of our own services (labeled \"PR\").\nGoogle's privacy policy (https://policies.google.com/privacy) and its ads policies (https://policies.google.com/technologies/ads) apply to Google AdSense.",
  },

  "legal.licenses.title": { ja: "オープンソースライセンス", en: "Open-source licenses" },
  "legal.licenses.s0h": { ja: "css-animations", en: "css-animations" },
  "legal.licenses.s0b": {
    ja: "本サービスの UI モーション (スクワッシュ & オーバーシュートによるポップイン、跳ねるドットのローディング表示) は、yui540 による css-animations (https://github.com/yui540/css-animations) を参考に作成しています。\nCopyright (c) 2025 yui540\n上記の著作物は MIT ライセンスで公開されています。MITライセンスの全文は http://opensource.org/licenses/MIT で確認できます。",
    en: "The Service's UI motion (pop-in with squash and overshoot, bouncing-dot loading indicator) is based on css-animations by yui540 (https://github.com/yui540/css-animations).\nCopyright (c) 2025 yui540\nThe work above is released under the MIT License. The full MIT License text is available at http://opensource.org/licenses/MIT.",
  },

  "email.otp.loginSubject": { ja: "{product} ログインコード", en: "{product} sign-in code" },
  "email.otp.changeSubject": {
    ja: "{product} メールアドレス変更コード",
    en: "{product} email change code",
  },
  "email.otp.loginLead": {
    ja: "ログイン用の確認コードは以下の通りです。5分以内に入力してください。",
    en: "Your sign-in verification code is below. Enter it within 5 minutes.",
  },
  "email.otp.changeLead": {
    ja: "メールアドレス変更用の確認コードは以下の通りです。5分以内に入力してください。",
    en: "Your email change verification code is below. Enter it within 5 minutes.",
  },
  "email.otp.disregard": {
    ja: "心当たりがない場合は、このメールを破棄してください。",
    en: "If you did not request this, please discard this email.",
  },
  "email.approved.subject": {
    ja: "[{product}] アカウントが承認されました",
    en: "[{product}] Your account has been approved",
  },
  "email.approved.lead": {
    ja: "{product} のアカウントが管理者に承認され、利用できるようになりました。",
    en: "Your {product} account has been approved by an administrator and is now available.",
  },
  "email.approved.body": {
    ja: "ログインして、グループの作成または招待コードでの参加から始めてください。",
    en: "Log in to get started by creating a group or joining with an invite code.",
  },
  "email.approved.open": { ja: "{product} を開く", en: "Open {product}" },

  "digest.subject": { ja: "[{product}] 今週のサマリー ({date})", en: "[{product}] Weekly summary ({date})" },
  "digest.tasks": { ja: "期限が近いタスク", en: "Tasks due soon" },
  "digest.events": { ja: "今週のイベント", en: "Events this week" },
  "digest.decisions": { ja: "新しい決定事項", en: "New decisions" },
  "digest.unanswered": { ja: "出欠未回答", en: "awaiting response" },
  "digest.noDue": { ja: "期限なし", en: "No due date" },
  "digest.empty": { ja: "今週の更新はありません。", en: "No updates this week." },
  "digest.open": { ja: "{product} を開く", en: "Open {product}" },
  "digest.stop": {
    ja: "このメールは {product} のマイ設定から配信を停止できます。",
    en: "You can stop these emails in {product} personal settings.",
  },
} as const satisfies Record<string, Localized>;

export type MessageKey = keyof typeof MESSAGES;

export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const entry: Localized = MESSAGES[key];
  const template = entry[locale] || entry.ja;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));
}

/** Accept-Language / navigator.language から既定ロケールを決める。日本語以外は英語。 */
export function detectLocale(language?: string | null): Locale {
  const tag = language?.split(",")[0]?.trim().toLowerCase() ?? "";
  return tag.startsWith("ja") ? "ja" : "en";
}

/** DB / localStorage の値を検証して Locale にする。未設定は null。 */
export function parseLocale(value: unknown): Locale | null {
  return value === "ja" || value === "en" ? value : null;
}

/** ログイン前の初期ロケール。保存設定 (localStorage) があればそれを優先し、無ければブラウザ言語。 */
export function resolveInitialLocale(saved: unknown, language?: string | null): Locale {
  return parseLocale(saved) ?? detectLocale(language);
}

/** シェル (document.title とヘッダー) のロケール。ログイン後の画面は日本語のみなので ja に揃える。 */
export function appShellLocale(locale: Locale, loggedIn: boolean): Locale {
  return loggedIn ? "ja" : locale;
}
