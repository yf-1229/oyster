import { useCallback, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { shouldStartCardDrag, type DragPoint } from "../shared/drag";

/**
 * カードを「どこを掴んでも」ドラッグできるようにする (マウス・ペン)。
 *
 * HTML の `draggable` は使わない。draggable を付けるとブラウザが mousedown の
 * 時点で文字選択を奪い、カードの中の文字が user-select: none になって
 * コピーできなくなる。代わりに pointerdown / pointermove を自分で見て、
 * カードの外へ抜け出したときだけドラッグを始める (`shouldStartCardDrag`)。
 * カードの中で動かしている間はブラウザの文字選択に任せる。
 */

/** ここを押したときはドラッグしない (中のボタン・メニュー・入力欄)。 */
const NO_DRAG_SELECTOR =
  "button, a, input, textarea, select, [role='menuitem'], [role='button'], [data-no-drag]";

/** ドラッグ中に body へ付けるクラス。選択の伸長を止める (theme.ts の CSS)。 */
export const CARD_DRAGGING_CLASS = "oc-card-dragging";

export type CardDragPayload = { kind: "task" | "file"; id: string; title: string };

export type CardDragHandlers = {
  /** ドラッグ中のカードは薄く表示する。 */
  dragging: boolean;
  /** ポインターに追従する鬼影を描く位置。ドラッグ外では null。 */
  point: DragPoint | null;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  /** ドラッグ直後に飛んでくる click (詳細を開く) を飲み込む。 */
  onClickCapture: (event: MouseEvent<HTMLElement>) => void;
};

export function useCardDrag({
  enabled,
  payload,
  onMove,
  onDrop,
  onCancel,
}: {
  enabled: boolean;
  payload: CardDragPayload;
  /** ドラッグ中に毎回呼ぶ。落とす先の判定は呼び出し側が行う。 */
  onMove?: (payload: CardDragPayload, point: DragPoint) => void;
  onDrop: (payload: CardDragPayload, point: DragPoint) => void;
  /** 途中で取り消された (Esc・別ウィンドウ・pointercancel)。 */
  onCancel?: () => void;
}): CardDragHandlers {
  const [point, setPoint] = useState<DragPoint | null>(null);
  /** ドラッグ直後の click を 1 回だけ捨てるための印。 */
  const justDragged = useRef(false);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const callbacksRef = useRef({ onMove, onDrop, onCancel });
  callbacksRef.current = { onMove, onDrop, onCancel };

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled) return;
      // 左ボタンだけ。右クリックや中クリックはメニューやスクロールに譲る。
      if (event.button !== 0) return;
      // タッチはスクロールを優先する (メニューの「〜へ移動」を使う)。
      if (event.pointerType === "touch") return;
      const target = event.target as HTMLElement | null;
      const control = target?.closest(NO_DRAG_SELECTOR);
      // カード根元の role="button" はドラッグ可能。内側の操作部品だけを除外する。
      if (control && control !== event.currentTarget) return;

      justDragged.current = false;
      const rect = event.currentTarget.getBoundingClientRect();
      const start = { x: event.clientX, y: event.clientY };
      let active = false;

      const stopListening = () => {
        window.removeEventListener("pointermove", handleMove, true);
        window.removeEventListener("pointerup", handleUp, true);
        window.removeEventListener("pointercancel", handleCancel, true);
        window.removeEventListener("keydown", handleKey, true);
      };

      function handleKey(key: KeyboardEvent) {
        if (key.key !== "Escape") return;
        key.preventDefault();
        handleCancel();
      }

      function handleMove(move: PointerEvent) {
        const next = { x: move.clientX, y: move.clientY };
        if (!active) {
          if (!shouldStartCardDrag(start, next, rect)) return;
          active = true;
          justDragged.current = true;
          // ここまでで伸びていた文字選択を捨て、以後の伸長は body のクラスで止める。
          window.getSelection()?.removeAllRanges();
          document.body.classList.add(CARD_DRAGGING_CLASS);
        }
        move.preventDefault();
        setPoint(next);
        callbacksRef.current.onMove?.(payloadRef.current, next);
      }

      function handleUp(up: PointerEvent) {
        stopListening();
        if (!active) return;
        active = false;
        document.body.classList.remove(CARD_DRAGGING_CLASS);
        setPoint(null);
        callbacksRef.current.onDrop(payloadRef.current, { x: up.clientX, y: up.clientY });
        // click は pointerup の直後に届く。その後に印を戻す。
        window.setTimeout(() => {
          justDragged.current = false;
        }, 0);
      }

      function handleCancel() {
        stopListening();
        if (!active) return;
        active = false;
        document.body.classList.remove(CARD_DRAGGING_CLASS);
        setPoint(null);
        callbacksRef.current.onCancel?.();
        // Esc 後にカード外で離しても、次の本物の click を飲み込まない。
        window.setTimeout(() => {
          justDragged.current = false;
        }, 0);
      }

      window.addEventListener("pointermove", handleMove, true);
      window.addEventListener("pointerup", handleUp, true);
      window.addEventListener("pointercancel", handleCancel, true);
      window.addEventListener("keydown", handleKey, true);
    },
    [enabled],
  );

  const onClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (!justDragged.current) return;
    justDragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return { dragging: point !== null, point, onPointerDown, onClickCapture };
}
