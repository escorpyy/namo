export function AllBranchesBox({ checked, onChange }: { checked: boolean; onChange: (all: boolean) => void }) {
  return (
    <label className="flex items-center gap-1 text-[12px] text-slate-600">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />All branches
    </label>
  );
}
