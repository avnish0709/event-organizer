import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { HomePage } from '../pages/HomePage'
import { SettingsPage } from '../pages/SettingsPage'
import { StudioPage } from '../pages/StudioPage'
import { VenueDetailPage } from '../features/venues/pages/VenueDetailPage'
import { UploadPage } from '../features/upload/UploadPage'
import { WebsiteAssistant } from '../features/assistant/WebsiteAssistant'

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<HomePage />} />
        <Route path="venues/:venueId" element={<VenueDetailPage />} />
        <Route path="upload" element={<UploadPage />} />
        <Route path="studio" element={<StudioPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
      <WebsiteAssistant />
    </BrowserRouter>
  )
}
