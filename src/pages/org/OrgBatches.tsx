import BatchesPage from '../shared/BatchesPage';
import { orgNavItems } from './orgNav';

export default function OrgBatches() {
  return <BatchesPage navItems={orgNavItems} orgOnly />;
}
