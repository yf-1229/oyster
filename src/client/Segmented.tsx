import type { ReactNode } from "react";
import { GlassTabs } from "./liquid-glass/glass-tabs";

/**
 * セグメント。実体は Liquid Glass の GlassTabs で、選択位置がガラスのレンズとして
 * 滑って移動する (キーボードの矢印キーと radiogroup の挙動は @ui-sdk/react 側)。
 */
export function Segmented<T extends string>({
  value,
  onChange,
  items,
  ariaLabel = "表示切り替え",
}: {
  value: T;
  onChange: (value: T) => void;
  items: { value: T; label: string; icon?: ReactNode }[];
  ariaLabel?: string;
}) {
  return (
    <GlassTabs
      aria-label={ariaLabel}
      className="oc-quiet-labels w-full"
      value={value}
      onValueChange={onChange}
      options={items}
      size="md"
    />
  );
}
