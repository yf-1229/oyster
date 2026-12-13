import type HomeOutlinedIcon from "@mui/icons-material/HomeOutlined";
import { GlassTabs } from "./liquid-glass/glass-tabs";

export type NavItem<K extends string> = {
  key: K;
  label: string;
  icon: typeof HomeOutlinedIcon;
};

/**
 * サイドバー。実体は GlassTabs の縦置きで、選択中の項目がガラスのレンズとして残る。
 */
export function VerticalNav<K extends string>({
  items,
  value,
  onChange,
  ariaLabel,
}: {
  items: Array<NavItem<K>>;
  value: K;
  onChange: (key: K) => void;
  ariaLabel: string;
}) {
  return (
    <GlassTabs
      aria-label={ariaLabel}
      orientation="vertical"
      size="lg"
      className="oc-nav oc-quiet-labels w-full"
      value={value}
      onValueChange={onChange}
      options={items.map(({ key, label, icon: Icon }) => ({
        value: key,
        label,
        icon: <Icon sx={{ fontSize: 17 }} />,
      }))}
    />
  );
}
