"use client";

import { ChangePasswordCard } from "../../../../../components/settings/change-password-card";
import { ChangePinCard } from "../../../../../components/settings/change-pin-card";
import { TwoFactorCard } from "../../../../../components/settings/two-factor-card";
import { useAuthStore } from "../../../../../store/auth";
import { displayName } from "../../../../../lib/utils";

export default function AccountSettingsPage() {
    const user = useAuthStore((s) => s.user);

    return (
        <div className="max-w-xl space-y-6">
            <div className="surface-card p-6">
                <h2 className="font-semibold">Your details</h2>
                <dl className="mt-4 space-y-3 text-sm">
                    <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Name</dt>
                        <dd className="font-medium">{displayName(user)}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">{user?.email ? "Email" : "Cellphone"}</dt>
                        <dd className="font-medium">{user?.email ?? user?.phone}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Role</dt>
                        <dd className="font-medium">{user?.role}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Company</dt>
                        <dd className="font-medium">{user?.companyName}</dd>
                    </div>
                </dl>
                <p className="mt-4 text-xs text-muted-foreground">
                    These details are managed by your administrator under Team.
                </p>
            </div>

            {user?.hasPin && <ChangePinCard />}

            {user?.email && <ChangePasswordCard />}
            {user?.email && !user.hasPin && <TwoFactorCard />}
        </div>
    );
}
