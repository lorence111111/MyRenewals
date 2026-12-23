import { View } from 'react-native';
import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import type { MaterialDesignIconsIconName } from '@react-native-vector-icons/material-design-icons';
import type { RenewalIconName } from './documentIcons';

const iconNames: Record<RenewalIconName, MaterialDesignIconsIconName> = {
  passport: 'passport',
  id: 'card-account-details-outline',
  medical: 'medical-bag',
  pet: 'paw',
  pass: 'ticket-outline',
  membership: 'badge-account-outline',
  card: 'credit-card-outline',
  registration: 'card-text-outline',
  pollution: 'smog',
  shield: 'shield-check-outline',
  money: 'cash-multiple',
  home: 'home-outline',
  contract: 'file-document-outline',
  industry: 'factory',
  regulatory: 'scale-balance',
  certificate: 'certificate-outline',
  globe: 'web',
  lock: 'lock-outline',
  key: 'key-outline',
  vehicle: 'car-outline',
  bike: 'motorbike',
  truck: 'truck-outline',
  document: 'file-document-outline',
};

/** The same Material Design Icons family, tint, tile and footprint across renewals. */
export function DocumentIcon({ name, background }: { name: RenewalIconName; background: string }) {
  return (
    <View style={{ width: 44, height: 44, borderRadius: 13, backgroundColor: background, alignItems: 'center', justifyContent: 'center' }}>
      <MaterialDesignIcons name={iconNames[name]} color="#315d49" size={25} />
    </View>
  );
}
