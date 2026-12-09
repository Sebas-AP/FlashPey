// Constructores de llaves para la tabla única `FlashPay` (ver CLAUDE.md).
export const merchantPk = (merchantId: string) => `MERCHANT#${merchantId}`;
export const profileSk = () => "PROFILE";
export const chargeSk = (isoTs: string, chargeId: string) => `CHARGE#${isoTs}#${chargeId}`;
export const chargeSkPrefix = (datePrefix: string) => `CHARGE#${datePrefix}`;
export const platePk = (slug: string) => `PLATE#${slug}`;
export const plateSk = () => "PLATE";
export const peyRefPk = (peyId: string) => `PEYREF#${peyId}`;
export const peyRefSk = () => "REF";
export const webhookPk = (webhookId: string) => `WEBHOOK#${webhookId}`;
export const webhookSk = () => "EVT";
