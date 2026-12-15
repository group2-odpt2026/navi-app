/** OTPのGraphQL（GTFS API）の住所。開発中はViteがOTPへ中継するので相対パスでよい */
export const OTP_GRAPHQL_URL: string = import.meta.env.VITE_OTP_GRAPHQL_URL || '/otp/gtfs/v1';

/** 最初に入っている出発地・目的地（動作確認に使った区間） */
export const DEFAULT_ORIGIN = { label: '横浜駅西口', lat: 35.4658, lon: 139.6223 };
export const DEFAULT_DEST = { label: '又口橋', lat: 35.50314, lon: 139.6101 };

/** 一度に出してもらうルートの数 */
export const NUM_ITINERARIES = 5;
