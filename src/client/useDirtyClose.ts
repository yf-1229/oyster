import { useCallback } from "react";
import { useConfirm } from "./confirm";

/**
 * 入力途中でダイアログを閉じようとしたときの確認。
 *
 * MUI の Dialog は背景クリックと Esc の両方で onClose を呼ぶ。これをそのまま
 * 渡すと、長文を書いている最中に 1 タップで全部消える。dirty のときだけ
 * 「破棄しますか」を挟み、何も書いていなければ素直に閉じる。
 */
export function useDirtyClose(dirty: boolean, onClose: () => void) {
  const confirmDialog = useConfirm();
  return useCallback(async () => {
    if (!dirty) {
      onClose();
      return;
    }
    const discard = await confirmDialog({
      title: "入力を破棄しますか",
      message: "書きかけの内容は保存されません。",
      confirmLabel: "破棄する",
      danger: true,
    });
    if (discard) onClose();
  }, [confirmDialog, dirty, onClose]);
}
