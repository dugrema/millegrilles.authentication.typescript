import { expose } from 'comlink';
import { certificates, messageStruct } from 'millegrilles.cryptography'
import { ConnectionWorker, MessageResponse, SubscriptionCallback, SubscriptionParameters } from './connectionV3';
// import { ConnectionWorker, MessageResponse, SubscriptionCallback, SubscriptionParameters } from 'millegrilles.reactdeps.typescript'; // TODO

import '@solana/webcrypto-ed25519-polyfill';
import apiMapping from '@apiMapping-json';
import { DemandeCertificat } from '../webauthn';
import { ReponseListeApplicationsDeployeesV2 } from './responseTypes';

export type AuthenticationChallengePublicKeyType = {
    allowCredentials?: Array<{id: string, type: string}>,
    challenge: string,
    rpId?: string,
    timeout?: number,
    userVerification?: 'string',
};

export type AuthenticationChallengeType = {
    publicKey: AuthenticationChallengePublicKeyType,
};
export type DelegationChallengeType = string;
export type RegistrationChallengeType = {
    publicKey: {
        attestation?: string,
        authenticatorSelection?: {requireResidentKey?: boolean, userVerification?: string},
        challenge: string,
        extensions?: any,
        pubKeyCredParams?: Array<{alg: number, type: string}>,
        rp?: {id: string, name: string},
        timeout?: number,
        user?: {displayName?: string, id: string, name: string},
    }
};

export type WebauthChallengeResponse = {
    authentication_challenge?: AuthenticationChallengeType,
    delegation_challenge?: DelegationChallengeType,
    registration_challenge?: RegistrationChallengeType,
};

export type TotpSecretType = {
    correlation: string,
    qr_base64: string,
    secret_base32: string,
};


type AddAdministratorRoleResponse = MessageResponse & {
    nomUsager?: string,
    userId?: string,
    compte_prive?: boolean,
    delegation_globale?: string,
    delegations_date?: number,
    delegations_version?: number,
};

type CompteUsagerType = MessageResponse & {
    nomUsager: string,
    userId: string,
    compte_prive?: boolean,
    delegation_globale?: string,
    delegations_date?: number,
    delegations_version?: number,
};

type CurrentUserDetailType = {
    compte?: CompteUsagerType,
    authentication_challenge: AuthenticationChallengeType,
}

export type ActivationCodeResponse = MessageResponse & {
    code?: number | string,
    csr?: string,
    nomUsager?: string,
};

// export type TotpAuthenticationResponse = MessageResponse & {
//     pem: string,
// }

export class AuthenticationConnectionWorker extends ConnectionWorker {

    async authenticate(reconnect?: boolean) {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.authenticate(apiMapping, reconnect);
    }

    async registerAccount(username: string, csr: string): Promise<{ok?: boolean, certificat?: Array<string>}> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.emitWithAck('authentication_register', {nomUsager: username, csr});
    }

    /**
     * Wrapper for the certificates.generateCsr method.
     * The library returns the request as `csr`; it is mapped back to `pem` here so
     * `Login.tsx` and the existing `UserCertificateRequest` IDB entries keep working.
     * Also passes through the independent X25519 key for v2 encryption.
     * @param username 
     * @param userId 
     * @returns 
     */
    async createCertificateRequest(username: string, userId?: string): Promise<{pem: string, privateKeyPem: string, privateKey: Uint8Array, publicKey: Uint8Array, x25519PrivateKey: Uint8Array, x25519PrivateKeyPem: string, x25519PublicKey: Uint8Array}> {
        const result = await certificates.generateCsr(username, userId);
        return {
            pem: result.csr,
            privateKeyPem: result.privateKeyPem,
            privateKey: result.privateKey,
            publicKey: result.publicKey,
            x25519PrivateKey: result.x25519PrivateKey,
            x25519PrivateKeyPem: result.x25519PrivateKeyPem,
            x25519PublicKey: result.x25519PublicKey,
        };
    }

    async respondChallengeRegistrationWebauthn(response: Object): Promise<MessageResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return this.connection.sendCommand(response, 'CoreMaitreDesComptes', 'ajouterCle');
    }

    async generateWebauthChallenge(command: Object): Promise<WebauthChallengeResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        let response = this.connection.sendCommand(
            command, 'CoreMaitreDesComptes', 'genererChallenge', 
            {eventName: 'authentication_challenge_webauthn', role: 'private_webapi'}
        ) as WebauthChallengeResponse;
        return response;
    }

    async generateNewTotp(command: Object): Promise<MessageResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        const encryptedResponse = await this.connection.sendCommand(
            command, 'CoreMaitreDesComptes', 'generateOtp', 
            {eventName: 'command_new_totp_secret', noverif: true}
        ) as messageStruct.MilleGrillesMessage;
        if(!encryptedResponse) {
            throw new Error("No response received");
        }
        const response = await this.connection.verifyResponse(encryptedResponse) as MessageResponse;
        return response;
    }

    async registerNewTotp(command: Object): Promise<MessageResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        const response = await this.connection.sendCommand(
            command, 'CoreMaitreDesComptes', 'registerOtp', 
            {eventName: 'command_register_totp'}
        );
        return response;
    }

    async getApplicationList(): Promise<ReponseListeApplicationsDeployeesV2> {
        if(!this.connection) throw new Error("Connection is not initialized");
        // return this.connection.sendRequest({}, 'CoreTopologie', 'listeApplicationsDeployees', {eventName: 'request_application_list'});
        // return this.connection.sendRequest({}, 'CoreTopologie', 'listeUserappsDeployees', {eventName: 'request_userapps_list'});
        return this.connection.sendRequest({}, 'CoreTopologie', 'listeUserappsDeployeesV2', {eventName: 'request_userapps_list_v2'}) as Promise<ReponseListeApplicationsDeployeesV2>;
        // return this.connection.sendRequest({}, 'CoreTopologie', 'listeUserappsDeployeesV2') as Promise<ReponseListeApplicationsDeployeesV2>;
    }

    /**
     * @returns Current user certificate used for signing messsages.
     */
    async getMessageFactoryCertificate() {
        if(!this.connection) throw new Error("Connection is not initialized");
        return this.connection.getMessageFactoryCertificate();
    }
    
    async addAdministratorRole(command: Object): Promise<AddAdministratorRoleResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return this.connection.sendCommand(command, 'CoreMaitreDesComptes', 'ajouterDelegationSignee');
    }

    async getCurrentUserDetail(username: string, hostname: string): Promise<CurrentUserDetailType> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.sendRequest(
            {nomUsager: username, hostUrl: hostname}, 'CoreMaitreDesComptes', 'chargerUsager'
        ) as CurrentUserDetailType;
    }

    async signUserAccount(command: Object): Promise<{certificat?: Array<string>} & MessageResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.sendCommand(command, 'CoreMaitreDesComptes', 'signerCompteUsager');
    }

    async addRecoveryCsr(username: string, csr: string): Promise<MessageResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.emitWithAck('authentication_addrecoverycsr', {nomUsager: username, csr});
    }

    async verifyRecoveryCode(code: string): Promise<ActivationCodeResponse> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.sendRequest({code}, 'CoreMaitreDesComptes', 'getCsrRecoveryParcode');
    }

    async subscribeActivationCode(callback: SubscriptionCallback, publicKey: string): Promise<void> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.subscribeActivationCode(callback, publicKey);
    }

    async unsubscribeActivationCode(callback: SubscriptionCallback, publicKey: string): Promise<void> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.unsubscribeActivationCode(callback, publicKey);
    }

    async subscribe(subscribeEventName: string, callback: SubscriptionCallback, params?: SubscriptionParameters) {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.subscribe(subscribeEventName, callback, params);
    }

    async unsubscribe(subscribeEventName: string, callback: SubscriptionCallback, params?: SubscriptionParameters) {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection.unsubscribe(subscribeEventName, callback, params);
    }

    async verifyMessage(message: messageStruct.MilleGrillesMessage): Promise<MessageResponse | messageStruct.MilleGrillesMessage> {
        if(!this.connection) throw new Error("Connection is not initialized");
        return await this.connection?.verifyResponse(message);
    }
}

var worker = new AuthenticationConnectionWorker();
expose(worker);
