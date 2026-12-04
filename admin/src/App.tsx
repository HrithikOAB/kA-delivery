import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { Layout } from '@/components/Layout';
import { Loading } from '@/ui/kit';
import { Login } from '@/pages/Login';
import { Overview } from '@/pages/Overview';
import { Verification } from '@/pages/Verification';
import { Partners } from '@/pages/Partners';
import { PartnerProfile } from '@/pages/PartnerProfile';
import { PartnerEdit } from '@/pages/PartnerEdit';
import { LiveFleet } from '@/pages/LiveFleet';
import { Orders } from '@/pages/Orders';
import { OrderDetailPage } from '@/pages/OrderDetail';
import { Settings } from '@/pages/Settings';
import { ShiftSlots } from '@/pages/ShiftSlots';
import { Salary, SalaryInvoicePage } from '@/pages/Salary';
import type { ReactNode } from 'react';

function Protected({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <Loading label="Starting…" />;
  if (!me) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route path="/" element={<Overview />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="/orders/:orderId" element={<OrderDetailPage />} />
        <Route path="/partners" element={<Partners />} />
        <Route path="/partners/:riderId/edit" element={<PartnerEdit />} />
        <Route path="/partners/:riderId" element={<PartnerProfile />} />
        <Route path="/operations" element={<LiveFleet />} />
        <Route path="/verification" element={<Verification />} />
        <Route path="/salary" element={<Salary />} />
        <Route path="/salary/:invoiceId" element={<SalaryInvoicePage />} />
        <Route path="/shift-slots" element={<ShiftSlots />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
