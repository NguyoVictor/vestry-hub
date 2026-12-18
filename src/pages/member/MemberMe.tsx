import { Helmet } from "react-helmet-async";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight, LogOut } from "lucide-react";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { PageTransition } from "@/components/ui/PageTransition";
import { Button } from "@/components/ui/button";
import { ME_ITEMS } from "@/config/memberNav";
import { isMemberPathEnabled } from "@/config/modules";

// 18 Dec 2026: the Me tab: everything about the signed-in member.
export default function MemberMe() {
  const member = useMemberPortal();
  const navigate = useNavigate();
  const items = ME_ITEMS.filter((i) => isMemberPathEnabled(i.path, member.enabledModules));
  const name = [member.firstName, member.lastName].filter(Boolean).join(" ");

  const signOut = () => {
    localStorage.removeItem("member_session");
    navigate("/member/login");
  };

  return (
    <PageTransition>
      <Helmet><title>Me — Vestry</title></Helmet>
      <div className="max-w-lg mx-auto space-y-4">
        <div className="flex items-center gap-3">
          <span className="h-14 w-14 rounded-full bg-indigo-600 text-white text-xl font-bold flex items-center justify-center" aria-hidden="true">
            {(member.firstName || "?").charAt(0)}
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-bold truncate">{name || "My account"}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 truncate">{member.churchName}</p>
          </div>
        </div>
        <nav aria-label="My account" className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {items.map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className="flex items-center gap-3 px-4 min-h-[52px] border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <item.icon className="h-5 w-5 text-indigo-600" aria-hidden="true" />
              <span className="flex-1 text-sm font-medium">{item.label}</span>
              <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </Link>
          ))}
        </nav>
        <Button variant="outline" className="w-full gap-2 text-red-700 border-red-200 hover:bg-red-50" onClick={signOut}>
          <LogOut className="h-4 w-4" />Sign out
        </Button>
      </div>
    </PageTransition>
  );
}
