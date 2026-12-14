import { useState, useEffect } from 'react';
import { Purchases, Package, CustomerInfo, LogLevel } from '@revenuecat/purchases-js';

const API_KEY = import.meta.env.VITE_REVENUECAT_API_KEY;

// RevenueCat v1.x: Purchases.configure() returns the SDK instance.
// Keep it here so purchasePackage() can reuse the same configured client.
let purchasesInstance: Purchases | null = null;

export const useRevenueCat = () => {
  const [customerInfo, setCustomerInfo] = useState<CustomerInfo | null>(null);
  const [currentOffering, setCurrentOffering] = useState<Package[]>([]);
  const [isPro, setIsPro] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const init = async () => {
      // Create a timeout promise that resolves after 3 seconds
      const timeout = new Promise((resolve) => setTimeout(resolve, 3000));

      const rcInit = async () => {
        try {
            if (typeof Purchases?.configure !== 'function') {
              console.warn('RevenueCat SDK not available in this environment.');
              return;
            }

            if (!API_KEY) {
              console.warn('RevenueCat API Key not configured (VITE_REVENUECAT_API_KEY).');
              return;
            }

            Purchases.setLogLevel(LogLevel.Verbose);
            purchasesInstance = Purchases.configure(API_KEY, "my_app_user_id"); // Ideally use real user ID

            const info = await purchasesInstance.getCustomerInfo();
            setCustomerInfo(info);
            checkEntitlements(info);

            const offerings = await purchasesInstance.getOfferings();
            if (offerings.current) {
            setCurrentOffering(offerings.current.availablePackages);
            }
        } catch (e) {
            console.error("RevenueCat Init Error:", e);
        }
      };

      // Race the actual init against the timeout
      await Promise.race([rcInit(), timeout]);

      // Always stop loading after the race finishes (either success, error, or timeout)
      setLoading(false);
    };

    init();
  }, []);

  const checkEntitlements = (info: CustomerInfo) => {
    // "TheMAG.dev Pro" entitlement check as requested
    if (info.entitlements.active['TheMAG․dev Pro']) {
      setIsPro(true);
    } else {
      setIsPro(false);
    }
  };

  const purchasePackage = async (pkg: Package) => {
    try {
      if (!purchasesInstance) {
        console.warn('RevenueCat is not configured yet.');
        return false;
      }
      const { customerInfo } = await purchasesInstance.purchase({ rcPackage: pkg });
      setCustomerInfo(customerInfo);
      checkEntitlements(customerInfo);
      return true;
    } catch (e) {
      console.error("Purchase Error:", e);
      return false;
    }
  };

  return { isPro, currentOffering, purchasePackage, loading, customerInfo };
};
