#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    BytesN, ContractExecutable, ContractExecutableRef, Env, String, Vec,
};
#[contract]
pub struct FleetManager;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ManagerError {
    NotAdmin = 1,
    TagNotFound = 2,
    TagAlreadyExists = 3,
    ProposalAlreadyPending = 4,
    NoPendingProposal = 5,
    TimelockNotElapsed = 6,
    NoChange = 7,
    InvalidTimelock = 8,
    InstanceAlreadyDeployed = 9,
    Overflow = 10,
}
use ManagerError::*;
#[contracttype]
enum Key {
    Admin,
    MinTimelock,
    TagState(String),
    Pending(String),
    History(String),
    Instances,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct TagState {
    pub current_hash: BytesN<32>,
    pub version: u32,
}
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Pending {
    pub new_hash: BytesN<32>,
    pub proposed_at: u64,
    pub execute_after: u64,
}
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct UpgradeRecord {
    pub from_hash: BytesN<32>,
    pub to_hash: BytesN<32>,
    pub ledger: u32,
    pub timestamp: u64,
}
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct InstanceInfo {
    pub address: Address,
    pub tag: String,
    pub salt: BytesN<32>,
}

#[contractevent(topics=["published"])]
pub struct Published {
    #[topic]
    pub tag: String,
    pub wasm_hash: BytesN<32>,
    pub version: u32,
}
#[contractevent(topics=["proposed"])]
pub struct Proposed {
    #[topic]
    pub tag: String,
    pub new_hash: BytesN<32>,
    pub proposed_at: u64,
    pub execute_after: u64,
}
#[contractevent(topics=["cancelled"])]
pub struct Cancelled {
    #[topic]
    pub tag: String,
    pub new_hash: BytesN<32>,
}
#[contractevent(topics=["executed"])]
pub struct Executed {
    #[topic]
    pub tag: String,
    pub from_hash: BytesN<32>,
    pub to_hash: BytesN<32>,
    pub version: u32,
    pub ledger: u32,
    pub timestamp: u64,
}
#[contractevent(topics=["deployed"])]
pub struct Deployed {
    #[topic]
    pub tag: String,
    pub address: Address,
    pub salt: BytesN<32>,
    pub token: Address,
}

fn authorize(env: &Env, admin: Address) {
    let stored = FleetManager::admin(env.clone());
    if stored != admin {
        panic_with_error!(env, NotAdmin)
    }
    stored.require_auth();
}
fn pending(env: &Env, tag: &String) -> Pending {
    FleetManager::proposal(env.clone(), tag.clone())
        .unwrap_or_else(|| panic_with_error!(env, NoPendingProposal))
}
#[contractimpl]
impl FleetManager {
    pub fn __constructor(env: Env, admin: Address, min_timelock_secs: u64) {
        if min_timelock_secs == 0 {
            panic_with_error!(&env, InvalidTimelock)
        }
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::MinTimelock, &min_timelock_secs);
    }
    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }
    pub fn min_timelock(env: Env) -> u64 {
        env.storage().instance().get(&Key::MinTimelock).unwrap()
    }
    pub fn tag_state(env: Env, tag: String) -> TagState {
        env.storage()
            .persistent()
            .get(&Key::TagState(tag))
            .unwrap_or_else(|| panic_with_error!(&env, TagNotFound))
    }
    pub fn current_hash(env: Env, tag: String) -> BytesN<32> {
        Self::tag_state(env, tag).current_hash
    }
    pub fn instances(env: Env) -> Vec<InstanceInfo> {
        env.storage()
            .persistent()
            .get(&Key::Instances)
            .unwrap_or_else(|| Vec::new(&env))
    }
    pub fn history(env: Env, tag: String) -> Vec<UpgradeRecord> {
        Self::tag_state(env.clone(), tag.clone());
        env.storage().persistent().get(&Key::History(tag)).unwrap()
    }
    pub fn proposal(env: Env, tag: String) -> Option<Pending> {
        Self::tag_state(env.clone(), tag.clone());
        env.storage().persistent().get(&Key::Pending(tag))
    }
    pub fn publish_initial(env: Env, admin: Address, tag: String, wasm_hash: BytesN<32>) {
        authorize(&env, admin);
        let s = env.storage().persistent();
        let key = Key::TagState(tag.clone());
        if s.has(&key) || env.executable_refs().has(&tag) {
            panic_with_error!(&env, TagAlreadyExists)
        }
        env.executable_refs().set(&tag, &wasm_hash);
        s.set(
            &key,
            &TagState {
                current_hash: wasm_hash.clone(),
                version: 1,
            },
        );
        let first = UpgradeRecord {
            from_hash: BytesN::from_array(&env, &[0; 32]),
            to_hash: wasm_hash.clone(),
            ledger: env.ledger().sequence(),
            timestamp: env.ledger().timestamp(),
        };
        s.set(&Key::History(tag.clone()), &soroban_sdk::vec![&env, first]);
        Published {
            tag,
            wasm_hash,
            version: 1,
        }
        .publish(&env);
    }
    pub fn propose(env: Env, admin: Address, tag: String, new_hash: BytesN<32>) {
        authorize(&env, admin);
        let current = Self::current_hash(env.clone(), tag.clone());
        let key = Key::Pending(tag.clone());
        let s = env.storage().persistent();
        if s.has(&key) {
            panic_with_error!(&env, ProposalAlreadyPending)
        }
        if current == new_hash {
            panic_with_error!(&env, NoChange)
        }
        let proposed_at = env.ledger().timestamp();
        let execute_after = proposed_at
            .checked_add(Self::min_timelock(env.clone()))
            .unwrap_or_else(|| panic_with_error!(&env, Overflow));
        s.set(
            &key,
            &Pending {
                new_hash: new_hash.clone(),
                proposed_at,
                execute_after,
            },
        );
        Proposed {
            tag,
            new_hash,
            proposed_at,
            execute_after,
        }
        .publish(&env);
    }
    pub fn cancel(env: Env, admin: Address, tag: String) {
        authorize(&env, admin);
        let new_hash = pending(&env, &tag).new_hash;
        env.storage()
            .persistent()
            .remove(&Key::Pending(tag.clone()));
        Cancelled { tag, new_hash }.publish(&env);
    }
    pub fn execute(env: Env, tag: String) {
        let pending = pending(&env, &tag);
        let timestamp = env.ledger().timestamp();
        if timestamp < pending.execute_after {
            panic_with_error!(&env, TimelockNotElapsed)
        }
        env.executable_refs().set(&tag, &pending.new_hash);
        let state = Self::tag_state(env.clone(), tag.clone());
        let version = state
            .version
            .checked_add(1)
            .unwrap_or_else(|| panic_with_error!(&env, Overflow));
        let from_hash = state.current_hash;
        let to_hash = pending.new_hash;
        let ledger = env.ledger().sequence();
        let mut history = Self::history(env.clone(), tag.clone());
        history.push_back(UpgradeRecord {
            from_hash: from_hash.clone(),
            to_hash: to_hash.clone(),
            ledger,
            timestamp,
        });
        let s = env.storage().persistent();
        s.set(&Key::History(tag.clone()), &history);
        s.set(
            &Key::TagState(tag.clone()),
            &TagState {
                current_hash: to_hash.clone(),
                version,
            },
        );
        s.remove(&Key::Pending(tag.clone()));
        Executed {
            tag,
            from_hash,
            to_hash,
            version,
            ledger,
            timestamp,
        }
        .publish(&env);
    }
    pub fn deploy(env: Env, tag: String, salt: BytesN<32>, token: Address) -> Address {
        Self::tag_state(env.clone(), tag.clone());
        let deployer = env.deployer().with_current_contract(salt.clone());
        if deployer.deployed_address().exists() {
            panic_with_error!(&env, InstanceAlreadyDeployed)
        }
        let address = deployer.deploy_contract(
            ContractExecutable::ExternalRef(ContractExecutableRef {
                owner: env.current_contract_address(),
                tag: tag.clone(),
            }),
            (token.clone(),),
        );
        let mut rows = Self::instances(env.clone());
        rows.push_back(InstanceInfo {
            address: address.clone(),
            tag: tag.clone(),
            salt: salt.clone(),
        });
        env.storage().persistent().set(&Key::Instances, &rows);
        Deployed {
            tag,
            address: address.clone(),
            salt,
            token,
        }
        .publish(&env);
        address
    }
}
