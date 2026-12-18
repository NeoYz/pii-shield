import { Recognizer } from '../engine/types';
import { createPrivacyRedactRecognizer } from './privacy-redact';
import {
  createIranMobileRecognizer,
  createIranNationalIdRecognizer,
  createIranPostalCodeRecognizer,
  createIranShebaRecognizer,
} from './persian';
import {
  createCreditCardRecognizer,
  createDateRecognizer,
  createEinRecognizer,
  createEmailRecognizer,
  createEuVatRecognizer,
  createIbanRecognizer,
  createIpRecognizer,
  createItinRecognizer,
  createPhoneRecognizer,
  createSsnRecognizer,
  createUkNinoRecognizer,
  createUrlRecognizer,
} from './standard';
import {
  createAadhaarRecognizer,
  createApaarRecognizer,
  createBankAccountRecognizer,
  createCkycRecognizer,
  createCustomerIdRecognizer,
  createDrivingLicenseRecognizer,
  createGeoCoordinateRecognizer,
  createGstinRecognizer,
  createIfscRecognizer,
  createPanRecognizer,
  createPassportRecognizer,
  createPinCodeRecognizer,
  createPranRecognizer,
  createSwiftRecognizer,
  createUpiRecognizer,
  createUsBankAccountRecognizer,
  createVehicleRegistrationRecognizer,
  createVoterRecognizer,
} from './india';

/** The default recognizer registry. */
export function createDefaultRecognizers(
  options: {
    regionPack?: () => string;
  } = {},
): Recognizer[] {
  return [
    // Standard
    createEmailRecognizer(),
    createPhoneRecognizer(),
    createCreditCardRecognizer(),
    createIpRecognizer(),
    createUrlRecognizer(),
    createDateRecognizer(),
    createSsnRecognizer(),
    createItinRecognizer(),
    createEinRecognizer(),
    createIbanRecognizer(),
    createEuVatRecognizer(),
    createUkNinoRecognizer(),
    // India-specific
    createAadhaarRecognizer(),
    createPanRecognizer(),
    createUpiRecognizer(),
    createPinCodeRecognizer(),
    createDrivingLicenseRecognizer(),
    createGstinRecognizer(),
    createIfscRecognizer(),
    createSwiftRecognizer(),
    createBankAccountRecognizer(),
    createPassportRecognizer(),
    createVehicleRegistrationRecognizer(),
    createVoterRecognizer(),
    createCustomerIdRecognizer(),
    createApaarRecognizer(),
    createPranRecognizer(),
    createCkycRecognizer(),
    createGeoCoordinateRecognizer(),
    createUsBankAccountRecognizer(),
    createIranNationalIdRecognizer(),
    createIranShebaRecognizer(),
    createIranMobileRecognizer(),
    createIranPostalCodeRecognizer(),
    createPrivacyRedactRecognizer({ regionPack: options.regionPack }),
  ];
}
