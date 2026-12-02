import { AppProvider } from './context/AppContext';
import AppRoutes from './routes/AppRoutes';
import OfflineError from './components/OfflineError';
import { MotionConfig } from 'motion/react';

export default function App() {
  return (
    <MotionConfig transition={{ type: 'tween', duration: 0.18, ease: 'easeOut' }} reducedMotion="user">
    <AppProvider>
      <OfflineError />
      <AppRoutes />
    </AppProvider>
    </MotionConfig>
  );
}
