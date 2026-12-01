import BalancesPreview from './BalancesPreview'
import BalancesExpanded from './BalancesExpanded'

export default function Balances(props) {
  return props.expanded ? <BalancesExpanded {...props} /> : <BalancesPreview {...props} />
}
