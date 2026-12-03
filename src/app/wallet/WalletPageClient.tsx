"use client";

import React, { useState, useEffect } from 'react';
import { WalletDashboard } from './components';
import { LoadingState } from '@/components/core/Loading';

export default function WalletPageClient() {
    const [mounted, setMounted] = useState(false);

    // Only render after hydration
    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center pt-20">
                <LoadingState size="lg" variant="centered" message="Loading wallet dashboard..." />
            </div>
        );
    }

    return <WalletDashboard />;
}
