import { LoadingRegion, Skeleton, SkeletonHeader } from "@/components/ui/skeleton";
import { MESSAGES } from "@/modules/user/messages";

/** Estado "cargando" de Usuarios: titulo con su accion, la lista del equipo y las invitaciones, con la forma final. */
export default function UsersLoading() {
  return (
    <LoadingRegion label={MESSAGES.loading} className="space-y-6">
      <SkeletonHeader action />
      <div className="space-y-3">
        <Skeleton className="h-6 w-24" />
        <div className="space-y-3 xl:space-y-0 xl:card xl:overflow-hidden">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="flex items-center gap-4 card p-4 xl:rounded-none xl:shadow-none xl:border-t xl:border-border xl:first:border-t-0"
            >
              <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-2/3" />
              </div>
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="hidden h-11 w-28 rounded-full sm:block" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton className="h-6 w-48" />
        <div className="card space-y-2 p-4">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      </div>
    </LoadingRegion>
  );
}
