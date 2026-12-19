import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { appBaseUrl, growthEnabled } from './api.js';
import { GrowthAdminPage, GrowthPage } from './growth-page.js';
import { AboutPage } from './pages/AboutPage.js';
import { BookingPage } from './pages/BookingPage.js';
import { CardPage } from './pages/CardPage.js';
import { ChatPage } from './pages/ChatPage.js';
import { DevPage } from './pages/DevPage.js';
import { HomePage } from './pages/HomePage.js';
import { LearningPage } from './pages/LearningPage.js';
import { QuizPage } from './pages/QuizPage.js';
import { ResultPage } from './pages/ResultPage.js';
import { readAppRoute } from './router.js';
import './styles.css';

export {
  ApiError,
  guardedSummaryResult,
  hasRequiredBookingFields,
  isConfirmedAppointmentResponse,
  readAppointmentStatus,
  submitAppointmentWithRecovery,
  type AppointmentResponse,
  type AppointmentStatusResponse,
} from './api.js';

function App() {
  const [route, setRoute] = useState(() => readAppRoute(location, appBaseUrl));

  useEffect(() => {
    const updateRoute = () => setRoute(readAppRoute(location, appBaseUrl));
    window.addEventListener('hashchange', updateRoute);
    window.addEventListener('popstate', updateRoute);
    return () => {
      window.removeEventListener('hashchange', updateRoute);
      window.removeEventListener('popstate', updateRoute);
    };
  }, []);

  if (route.path === '/quiz') return <QuizPage />;
  if (route.path === '/card') return <CardPage />;
  if (route.path === '/about') return <AboutPage />;
  if (route.path === '/booking') return <BookingPage />;
  if (route.path === '/booking/result') return <ResultPage />;
  if (route.path === '/dev') return <DevPage />;
  if (route.path === '/admin/learning') return <LearningPage />;
  if (route.path === '/admin/growth' && growthEnabled) return <GrowthAdminPage />;
  if (route.path === '/growth' && growthEnabled) return <GrowthPage />;
  if (route.path === '/chat') return <ChatPage />;
  return <HomePage />;
}

if (typeof document !== 'undefined') createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
