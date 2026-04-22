import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ReactQueryDevtools } from "@tanstack/react-query-devtools"
import { BrowserRouter, Route, Routes } from "react-router-dom"
import { Layout } from "@/components/Layout"
import { OverviewPage } from "@/pages/OverviewPage"
import { KeysPage } from "@/pages/KeysPage"
import { KeyDetailPage } from "@/pages/KeyDetailPage"
import { RankingPage } from "@/pages/RankingPage"
import { AnalysisPage } from "@/pages/AnalysisPage"
import { HealthPage } from "@/pages/HealthPage"

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
    },
  },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<OverviewPage />} />
            <Route path="settings/keys" element={<KeysPage />} />
            <Route path="keys/:id" element={<KeyDetailPage />} />
            <Route path="ranking" element={<RankingPage />} />
            <Route path="analysis" element={<AnalysisPage />} />
            <Route path="health" element={<HealthPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  )
}
