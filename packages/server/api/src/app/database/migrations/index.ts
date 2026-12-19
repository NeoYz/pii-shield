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
import { migration0014QuotaReservations } from './0014-quota-reservations';
import { migration0015ApiKeyBinding } from './0015-api-key-binding';
import { migration0016OidcStates } from './0016-oidc-states';
import { migration0017ApiKeyScopes } from './0017-api-key-scopes';
import { migration0018PolicyVersions } from './0018-policy-versions';
import { migration0019SessionOwnership } from './0019-session-ownership';
import { migration0020ApplicationManagement } from './0020-application-management';
import { migration0021InitialConfigSnapshots } from './0021-initial-config-snapshots';
import { migration0022ApiKeyProject } from './0022-api-key-project';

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
  migration0014QuotaReservations,
  migration0015ApiKeyBinding,
  migration0016OidcStates,
  migration0017ApiKeyScopes,
  migration0018PolicyVersions,
  migration0019SessionOwnership,
  migration0020ApplicationManagement,
  migration0021InitialConfigSnapshots,
  migration0022ApiKeyProject,
];

export type { DatabaseMigration };
