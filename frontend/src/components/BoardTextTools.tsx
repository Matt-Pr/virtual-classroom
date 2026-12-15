import { Icon } from "./Icon";
import { objectColors, type BoardTextStyle } from "../boardObjects";

export function BoardTextTools({ style, onChange }: { style: BoardTextStyle; onChange: (next: BoardTextStyle) => void }) {
  return <div className="drawing-palette drawing-text-rack" role="group" aria-label="تنظیمات متن تخته">
    <label className="text-tool-control" title="فونت متن"><Icon name="font" size={18} />
      <select aria-label="فونت متن" value={style.font} onChange={(e) => onChange({ ...style, font: e.target.value as BoardTextStyle["font"] })}>
        <option value="vazir">وزیر</option><option value="vazir-bold">وزیر ضخیم</option>
        <option value="sans">DM Sans</option><option value="serif">Libre Baskerville</option>
      </select>
    </label>
    <label className="text-tool-control" title="اندازهٔ متن"><Icon name="textSize" size={19} />
      <select aria-label="اندازهٔ متن" value={style.size} onChange={(e) => onChange({ ...style, size: Number(e.target.value) })}>
        {[...new Set([14, 18, 22, 28, 36, 48, 64, 88, 120, style.size])].sort((a, b) => a - b)
          .map((size) => <option key={size} value={size}>{Number(size.toFixed(1)).toLocaleString("fa-IR")}</option>)}
      </select>
    </label>
    <label className="text-tool-control" title="رنگ متن"><i style={{ background: style.color }} />
      <select aria-label="رنگ متن" value={style.color} onChange={(e) => onChange({ ...style, color: e.target.value })}>
        {objectColors.map(([color, name]) => <option key={color} value={color}>{name}</option>)}
      </select>
    </label>
    <label className="text-tool-control" title="تراز متن"><Icon name="align" size={18} />
      <select aria-label="تراز متن" value={style.align} onChange={(e) => onChange({ ...style, align: e.target.value as BoardTextStyle["align"] })}>
        <option value="start">ابتدا</option><option value="center">وسط</option><option value="end">انتها</option>
      </select>
    </label>
    <label className="text-tool-control" title="جهت متن"><Icon name="direction" size={18} />
      <select aria-label="جهت متن" value={style.dir} onChange={(e) => onChange({ ...style, dir: e.target.value as BoardTextStyle["dir"] })}>
        <option value="rtl">راست‌به‌چپ</option><option value="ltr">چپ‌به‌راست</option>
      </select>
    </label>
  </div>;
}
