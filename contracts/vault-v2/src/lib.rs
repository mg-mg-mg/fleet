#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env,
};
#[contract]
pub struct FleetVault;
#[contracttype]
enum Key {
    Token,
    Balance(Address),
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
    TokenClient::new(env, &FleetVault::token(env.clone())).transfer(
        from,
        to,
        &amount,
    );
}
#[contractimpl]
impl FleetVault {
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&Key::Token, &token)
    }
    pub fn version(_env: Env) -> u32 {
        2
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
    pub fn sweep(env: Env, user: Address, to: Address) {
        user.require_auth();
        let amount = Self::balance(env.clone(), user.clone());
        if amount <= 0 {
            panic_with_error!(&env, EmptyBalance)
        }
        let vault = env.current_contract_address();
        if to == vault {
            panic_with_error!(&env, InvalidDestination)
        }
        env.storage()
            .persistent()
            .remove(&Key::Balance(user.clone()));
        transfer(&env, &vault, &to, amount);
        Swept { user, to, amount }.publish(&env);
    }
}
#[contractevent(topics=["swept"])]
pub struct Swept {
    #[topic]
    pub user: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}
