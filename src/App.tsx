import { Route, Routes } from 'react-router-dom';
import { Guard, Landing, Layout, NoAccess, RequireUser } from '@/app/Layout';
import { Dashboard } from '@/features/dashboard/Dashboard';
import { Approvals } from '@/features/approvals/Approvals';
import { BuyerList, BuyerDetail } from '@/features/buyers/Buyers';
import { EnquiryList, EnquiryDetail } from '@/features/enquiries/Enquiries';
import { QuotationList, QuotationDetail } from '@/features/quotations/Quotations';
import { OrderNew, OrdersWorkspace } from '@/features/orders/Orders';
import { FeasibilityPage } from '@/features/decision/Feasibility';
import { SimulatorPage } from '@/features/decision/Simulator';
import { AllocationPage } from '@/features/decision/Allocation';
import { ControlTower } from '@/features/monitoring/ControlTower';
import { Escalations } from '@/features/monitoring/Escalations';
import { Reports } from '@/features/reports/Reports';
import { IntegrationHealth } from '@/features/system/Integrations';
import { AuditLog } from '@/features/system/AuditLog';
import { UsersAndRoles } from '@/features/system/UsersRoles';

export function App() {
  return (
    <RequireUser>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Landing><Guard perm="dashboard.view"><Dashboard /></Guard></Landing>} />
          <Route path="approvals" element={<Guard perm="approvals.view"><Approvals /></Guard>} />
          <Route path="buyers" element={<Guard perm="buyers.view"><BuyerList /></Guard>} />
          <Route path="buyers/:id" element={<Guard perm="buyers.view"><BuyerDetail /></Guard>} />
          <Route path="enquiries" element={<Guard perm="enquiries.view"><EnquiryList /></Guard>} />
          <Route path="enquiries/:id" element={<Guard perm="enquiries.view"><EnquiryDetail /></Guard>} />
          <Route path="quotations" element={<Guard perm="quotations.view"><QuotationList /></Guard>} />
          <Route path="quotations/:id" element={<Guard perm="quotations.view"><QuotationDetail /></Guard>} />
          <Route path="orders" element={<Guard perm="orders.view"><OrdersWorkspace /></Guard>} />
          <Route path="orders/new" element={<Guard perm="orders.create"><OrderNew /></Guard>} />
          <Route path="orders/:id" element={<Guard perm="orders.view"><OrdersWorkspace /></Guard>} />
          <Route path="feasibility" element={<Guard perm="feasibility.view"><FeasibilityPage /></Guard>} />
          <Route path="simulator" element={<Guard perm="simulator.view"><SimulatorPage /></Guard>} />
          <Route path="allocation" element={<Guard perm="allocation.view"><AllocationPage /></Guard>} />
          <Route path="control-tower" element={<Guard perm="control_tower.view"><ControlTower /></Guard>} />
          <Route path="escalations" element={<Guard perm="escalations.view"><Escalations /></Guard>} />
          <Route path="reports" element={<Guard perm="reports.view"><Reports /></Guard>} />
          <Route path="admin/users" element={<Guard perm="users.manage"><UsersAndRoles /></Guard>} />
          <Route path="admin/integration" element={<Guard perm="integrations.view"><IntegrationHealth /></Guard>} />
          <Route path="admin/audit" element={<Guard perm="audit.view"><AuditLog /></Guard>} />
          <Route path="*" element={<NoAccess />} />
        </Route>
      </Routes>
    </RequireUser>
  );
}
