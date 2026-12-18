import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { useMemberPortal } from "@/contexts/MemberPortalContext";
import { PageTransition } from "@/components/ui/PageTransition";
import { CHURCH_ITEMS } from "@/config/memberNav";
import { isMemberPathEnabled } from "@/config/modules";
import { cn } from "@/lib/utils";

// 18 Dec 2026: the Church tab: everything the church shares with members.
export default function MemberChurch() {
  const member = useMemberPortal();
  const items = CHURCH_ITEMS.filter((i) => isMemberPathEnabled(i.path, member.enabledModules));

  return (
    <PageTransition>
      <Helmet><title>Church — Vestry</title></Helmet>
      <div className="max-w-lg mx-auto space-y-4">
        <div>
          <h1 className="text-2xl font-bold">Church</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">What {member.churchName} shares with members</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {items.map((item) => (
            <Link
              key={item.path}
              to={item.path}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3 min-h-[104px] hover:border-indigo-300 transition-colors"
            >
              <span className={cn("h-10 w-10 rounded-xl flex items-center justify-center", item.tint)}>
                <item.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.label}</span>
            </Link>
          ))}
        </div>
      </div>
    </PageTransition>
  );
}
