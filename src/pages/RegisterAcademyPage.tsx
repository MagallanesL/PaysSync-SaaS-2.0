import { Navigate } from "react-router-dom";
import { AuthEntryPanel } from "../components/auth/AuthEntryPanel";
import { useAuth } from "../contexts/AuthContext";

export function RegisterAcademyPage() {
  const { firebaseUser, isRoot, membership, loading, isPreviewMode } = useAuth();

  if (isPreviewMode) {
    return <Navigate to="/app/dashboard" replace />;
  }

  if (!loading && firebaseUser) {
    if (isRoot) return <Navigate to="/root/dashboard" replace />;
    if (membership) return <Navigate to="/app/dashboard" replace />;
    return <Navigate to="/no-membership" replace />;
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-bg px-4 py-10 text-text">
      <div className="z-10 w-full">
        <AuthEntryPanel initialMode="register" />
      </div>
    </div>
  );
}
