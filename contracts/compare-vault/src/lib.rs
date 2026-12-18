#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, BytesN, Env,
};
#[contract]
pub struct FleetVault;
#[contracttype]
enum Key {
    Token,
    Balance(Address),
    Admin,
}
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    InvalidAmount = 1,
    InsufficientBalance = 2,
    EmptyBalance = 3,
    Overflow = 4,
    InvalidDestination = 5,
    Unauthorized = 6,
}
use VaultError::*;
#[contractevent(topics=["deposited"])]
pub struct Deposited {
    #[topic]
    pub from: Address,
    pub amount: i128,
}
#[contractevent(topics=["withdrawn"])]
pub struct Withdrawn {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

fn transfer(env: &Env, from: &Address, to: &Address, amount: i128) {
    TokenClient::new(env, &FleetVault::token(env.clone())).transfer(from, to, &amount);
}
#[contractimpl]
impl FleetVault {
    pub fn __constructor(env: Env, token: Address, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Token, &token)
    }
    pub fn version(_env: Env) -> u32 {
        1
    }
    pub fn token(env: Env) -> Address {
        env.storage().instance().get(&Key::Token).unwrap()
    }
    pub fn balance(env: Env, user: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(user))
            .unwrap_or(0)
    }
    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, InvalidAmount)
        }
        let total = Self::balance(env.clone(), from.clone())
            .checked_add(amount)
            .unwrap_or_else(|| panic_with_error!(&env, Overflow));
        transfer(&env, &from, &env.current_contract_address(), amount);
        env.storage()
            .persistent()
            .set(&Key::Balance(from.clone()), &total);
        Deposited { from, amount }.publish(&env);
    }
    pub fn withdraw(env: Env, user: Address, amount: i128) {
        user.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, InvalidAmount)
        }
        let balance = Self::balance(env.clone(), user.clone());
        if balance < amount {
            panic_with_error!(&env, InsufficientBalance)
        }
        let key = Key::Balance(user.clone());
        let s = env.storage().persistent();
        if amount == balance {
            s.remove(&key)
        } else {
            s.set(&key, &(balance - amount))
        }
        transfer(&env, &env.current_contract_address(), &user, amount);
        Withdrawn { user, amount }.publish(&env);
    }
    pub fn upgrade(env: Env, admin: Address, new_hash: BytesN<32>) {
        let stored: Address = env.storage().instance().get(&Key::Admin).unwrap();
        if admin != stored {
            panic_with_error!(&env, Unauthorized)
        }
        stored.require_auth();
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(new_hash.clone()));
        Upgraded { new_hash }.publish(&env);
    }
}
#[contractevent(topics=["upgraded"])]
pub struct Upgraded {
    pub new_hash: BytesN<32>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        symbol_short, testutils::Address as _, token::StellarAssetClient, Error, IntoVal,
    };

    #[test]
    fn only_admin_can_switch_and_v2_preserves_deposits() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let user = Address::generate(&env);
        let token = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let id = env.register(
            &include_bytes!("../../../target/wasm32v1-none/release/fleet_compare_vault.wasm")[..],
            (token.clone(), admin.clone()),
        );
        let v = FleetVaultClient::new(&env, &id);
        let hash = env.deployer().upload_contract_wasm(
            &include_bytes!("../../../target/wasm32v1-none/release/fleet_vault_v2.wasm")[..],
        );
        StellarAssetClient::new(&env, &token)
            .mock_all_auths()
            .mint(&user, &100);
        v.mock_all_auths().deposit(&user, &100);
        assert_eq!(
            v.try_upgrade(&user, &hash),
            Err(Ok(Error::from_contract_error(6)))
        );
        assert!(v.mock_auths(&[]).try_upgrade(&admin, &hash).is_err());
        assert_eq!(v.version(), 1);
        v.mock_all_auths().upgrade(&admin, &hash);
        assert_eq!(v.version(), 2);
        assert_eq!(v.token(), token);
        assert_eq!(v.balance(&user), 100);
        env.mock_all_auths();
        env.invoke_contract::<()>(
            &id,
            &symbol_short!("sweep"),
            (user.clone(), user.clone()).into_val(&env),
        );
        assert_eq!(v.balance(&user), 0);
        assert_eq!(TokenClient::new(&env, &token).balance(&user), 100);
    }
}
