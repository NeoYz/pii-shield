import {
  DatabaseMigration,
  migration0001InitialSchema,
} from './0001-initial-schema';
import { migration0002AppNerBackends } from './0002-app-ner-backends';
import { migration0003CustomRecognizers } from './0003-custom-recognizers';
import { migration0004RecognizerOverrides } from './0004-recognizer-overrides';
import { migration0005Settings } from './0005-settings';
import { migration0006Finetune } from './0006-finetune';
import { migration0007Users } from './0007-users';
import { migration0009Billing } from './0009-billing';
import { migration0010Projects } from './0010-projects';
import { migration0011ProjectSettings } from './0011-project-settings';
import { migration0012ApiKeys } from './0012-api-keys';
import { migration0013AuthEmails } from './0013-auth-emails';

export const migrations: DatabaseMigration[] = [
  migration0001InitialSchema,
  migration0002AppNerBackends,
  migration0003CustomRecognizers,
  migration0004RecognizerOverrides,
  migration0005Settings,
  migration0006Finetune,
  migration0007Users,
  migration0009Billing,
  migration0010Projects,
  migration0011ProjectSettings,
  migration0012ApiKeys,
  migration0013AuthEmails,
];

export type { DatabaseMigration };
