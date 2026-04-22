import { Link, NavLink, Outlet } from "react-router-dom"

const NAV = [
  { to: "/", label: "Overview" },
  { to: "/settings/keys", label: "API Keys" },
  { to: "/ranking", label: "Ranking" },
  { to: "/analysis", label: "Analysis" },
  { to: "/health", label: "Health" },
]

export function Layout() {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b bg-card sticky top-0 z-40">
        <div className="max-w-screen-xl mx-auto px-4 h-14 flex items-center gap-8">
          <Link to="/" className="font-semibold text-base shrink-0">
            ZenMux Insight
          </Link>
          <nav className="flex gap-1">
            {NAV.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) =>
                  `px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
                  }`
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="flex-1 max-w-screen-xl mx-auto w-full px-4 py-8">
        <Outlet />
      </main>
    </div>
  )
}
