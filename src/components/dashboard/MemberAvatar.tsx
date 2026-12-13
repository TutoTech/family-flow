/**
 * Avatar d'un membre de la famille : emoji, photo (signée à l'affichage) ou initiales.
 */

import React from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useAvatarSrc } from "@/hooks/useAvatarSrc";

interface MemberAvatarProps {
  avatarUrl: string | null;
  name: string;
  className?: string;
  textClass?: string;
  roleClass?: string;
}

const getInitials = (n: string) =>
  n.split(" ").map((p) => p[0]).join("").toUpperCase().slice(0, 2) || "?";

const MemberAvatar = React.forwardRef<HTMLSpanElement, MemberAvatarProps>(
  ({ avatarUrl, name, className = "h-8 w-8", textClass = "text-xs", roleClass = "" }, ref) => {
    const { emoji, src } = useAvatarSrc(avatarUrl);
    return (
      <Avatar className={className} ref={ref}>
        {emoji ? (
          <AvatarFallback className={`${textClass} bg-primary/10`}>{emoji}</AvatarFallback>
        ) : (
          <>
            <AvatarImage src={src} />
            <AvatarFallback className={`${textClass} ${roleClass || "bg-primary/10 text-primary"}`}>
              {getInitials(name)}
            </AvatarFallback>
          </>
        )}
      </Avatar>
    );
  }
);
MemberAvatar.displayName = "MemberAvatar";

export default MemberAvatar;
