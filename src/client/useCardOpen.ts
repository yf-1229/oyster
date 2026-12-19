import {
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from "react";

/** カード内のテキストが選択されているか (ドラッグ選択直後の click を無視するため)。 */
function hasSelectedText(element: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(element)) return true;
  }
  return false;
}

/** 単クリックで開くまでの猶予。ダブルクリック (単語選択) の 1 回目で開かないようにする。 */
const CARD_OPEN_DELAY_MS = 200;

/** カード内の操作部品。これらのクリックでは詳細を開かない。 */
const CARD_CONTROL_SELECTOR =
  "button, a, input, textarea, select, [role='menuitem'], [role='button']";

function isCardControl(target: EventTarget | null, root: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const control = target.closest(CARD_CONTROL_SELECTOR);
  // カード自身に role="button" を付けても、根元まで「中の操作」とみなさない。
  return !!control && control !== root;
}

/**
 * カードの単クリックで詳細を開くためのハンドラ。キーボード操作はカード内のボタンが担う。
 *
 * ブラウザはドラッグ選択の mouseup でも click を発火するため、そのまま開くと
 * 選択したテキストがダイアログに隠れてコピーできない。選択中は開かず、
 * ダブルクリック / トリプルクリックでも開かないようにする。
 *
 * @param delay false なら猶予なしで開く。外部リンクの window.open を
 *   ユーザー操作と同じタスクで呼ぶ必要がある場合に使う。
 */
export function useCardOpen(open: () => void, delay = true) {
  const timer = useRef<number | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // アンマウント後にダイアログを開かないようにタイマーを片付ける。
  useEffect(() => cancel, [cancel]);

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      origin.current = { x: event.clientX, y: event.clientY };
      moved.current = false;
      // 2 回目の押下 (ダブルクリック) が来たら、1 回目のクリックで予約した open を取り消す。
      cancel();
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = origin.current;
      if (!start) return;
      if (Math.abs(event.clientX - start.x) > 4 || Math.abs(event.clientY - start.y) > 4) {
        moved.current = true;
      }
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (
        moved.current ||
        // 2 回目以降のクリック (ダブルクリック・トリプルクリック) では開かない。
        event.detail > 1 ||
        hasSelectedText(event.currentTarget) ||
        isCardControl(event.target, event.currentTarget)
      ) {
        cancel();
        return;
      }
      cancel();
      if (!delay) {
        open();
        return;
      }
      timer.current = window.setTimeout(() => {
        timer.current = null;
        open();
      }, CARD_OPEN_DELAY_MS);
    },
    onDoubleClick: (event: MouseEvent<HTMLElement>) => {
      cancel();
      if (!delay) return;
      // テキスト以外 (余白など) のダブルクリックは、単なる素早い 2 クリックとして開く。
      // テキスト上なら単語が選択されているので開かない。
      if (!hasSelectedText(event.currentTarget) && !isCardControl(event.target, event.currentTarget)) {
        open();
      }
    },
  };
}
