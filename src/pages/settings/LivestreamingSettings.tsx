// Settings > Livestreaming: the church's saved streaming providers (Finding 16).
// Same component as the Providers tab on the Livestreaming page; Media access rules.
import { Helmet } from "react-helmet-async";
import { useChurch } from "@/contexts/ChurchContext";
import { usePermissions } from "@/hooks/usePermissions";
import { ReadOnlyBanner } from "@/components/shared/ReadOnlyBanner";
import { LivestreamProviders } from "@/components/livestream/LivestreamProviders";

export default function LivestreamingSettings() {
  const church = useChurch();
  const { isReadOnly } = usePermissions();
  const readOnly = isReadOnly("media_management");
  return (
    <div className="space-y-4">
      <Helmet><title>Livestreaming settings</title></Helmet>
      {readOnly && <ReadOnlyBanner permission="media_management" />}
      <LivestreamProviders tenantId={church.tenantId} readOnly={readOnly} />
    </div>
  );
}
