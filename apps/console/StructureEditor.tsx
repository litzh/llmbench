import type { Family } from 'rotation/family'
import { FamilyEditor, newDesign } from 'rotation/ui'
import 'rotation/ui/style.css'

export default function StructureEditor({
  source,
  apply,
  close,
}: {
  source?: Family
  apply: (family: Family) => void
  close: () => void
}) {
  return (
    <div className="rotation">
      <FamilyEditor {...(source ? { source } : newDesign())} onApply={apply} close={close} />
    </div>
  )
}
