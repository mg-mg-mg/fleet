use fleet_manager::*;
use soroban_sdk::{
    contractclient,
    testutils::{Address as _, Ledger as _},
    token, Address, BytesN, Env, String,
};
const V1: &[u8] = include_bytes!("../../../target/wasm32v1-none/release/fleet_vault_v1.wasm");
const V2: &[u8] = include_bytes!("../../../target/wasm32v1-none/release/fleet_vault_v2.wasm");
const D: i128 = 1_000_000_000;
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn version(env: Env) -> u32;
    fn token(env: Env) -> Address;
    fn balance(env: Env, user: Address) -> i128;
    fn deposit(env: Env, from: Address, amount: i128);
    fn withdraw(env: Env, user: Address, amount: i128);
    fn sweep(env: Env, user: Address, to: Address);
}
struct Fleet {
    e: Env,
    m: Address,
    admin: Address,
    token: Address,
    users: [Address; 3],
    to: Address,
    tag: String,
    v1: BytesN<32>,
    v2: BytesN<32>,
    ids: std::vec::Vec<Address>,
}
impl Fleet {
    fn manager(&self) -> FleetManagerClient<'_> {
        FleetManagerClient::new(&self.e, &self.m)
    }
    fn vault(&self, i: usize) -> VaultClient<'_> {
        VaultClient::new(&self.e, &self.ids[i])
    }
    fn sac(&self, a: &Address) -> i128 {
        token::TokenClient::new(&self.e, &self.token).balance(a)
    }
    fn propose(&self, h: &BytesN<32>) {
        self.manager()
            .mock_all_auths()
            .propose(&self.admin, &self.tag, h)
    }
    fn execute(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
        self.e.ledger().set_sequence_number(118);
        self.manager().mock_auths(&[]).execute(&self.tag);
        assert!(self.e.auths().is_empty());
    }
    fn new(stage: u8) -> Self {
        let e = Env::default();
        e.ledger().set_timestamp(1000);
        e.ledger().set_sequence_number(100);
        let admin = Address::generate(&e);
        let m = e.register(FleetManager, (admin.clone(), 90u64));
        let token = e
            .register_stellar_asset_contract_v2(Address::generate(&e))
            .address();
        let users = std::array::from_fn(|_| Address::generate(&e));
        for u in &users {
            token::StellarAssetClient::new(&e, &token)
                .mock_all_auths()
                .mint(u, &(2 * D));
        }
        let mut f = Self {
            admin,
            m,
            token,
            users,
            to: Address::generate(&e),
            tag: String::from_str(&e, "vault"),
            v1: e.deployer().upload_contract_wasm(V1),
            v2: e.deployer().upload_contract_wasm(V2),
            ids: vec![],
            e,
        };
        if stage >= 1 {
            f.manager()
                .mock_all_auths()
                .publish_initial(&f.admin, &f.tag, &f.v1);
            for i in 1..=3 {
                let a = f.manager().mock_auths(&[]).deploy(
                    &f.tag,
                    &BytesN::from_array(&f.e, &[i; 32]),
                    &f.token,
                );
                f.ids.push(a);
            }
        }
        if stage >= 2 {
            for (i, u) in f.users.iter().enumerate() {
                f.vault(i).mock_all_auths().deposit(u, &D);
                let auth = f.e.auths();
                assert_eq!(auth[0].0, *u);
                assert_eq!(auth[0].1.sub_invocations.len(), 1);
            }
        }
        if stage >= 3 {
            f.propose(&f.v2)
        }
        if stage >= 4 {
            f.execute(1090)
        }
        f
    }
}
#[test]
fn atomic_sweep() {
    let f = Fleet::new(3);
    for i in 0..3 {
        assert_eq!(f.vault(i).version(), 1);
    }
    f.execute(1090);
    for (i, u) in f.users.iter().enumerate() {
        let v = f.vault(i);
        assert_eq!(v.version(), 2);
        assert_eq!(v.token(), f.token);
        assert_eq!(v.balance(u), D);
        v.mock_all_auths().sweep(u, &f.to);
        assert_eq!(v.balance(u), 0);
        assert_eq!(f.sac(&f.ids[i]), 0);
        assert_eq!(f.sac(u), D);
        assert_eq!(f.sac(&f.to), (i as i128 + 1) * D);
    }
}

use soroban_sdk::{
    events::Event,
    testutils::Events as _,
    xdr::{ContractEventBody, ScError, ScErrorCode, ScErrorType, ScVal},
    Error,
};
use ManagerError::*;
fn err(code: ManagerError) -> Error {
    Error::from_contract_error(code as u32)
}
// try_call masks non-contract errors. The original cause is in the host diagnostics.
fn host_failure(env: &Env, error: Error, expected: ScError) {
    assert_eq!(
        error,
        Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction)
    );
    let events = env.host().get_events().unwrap();
    assert!(
        events.0.iter().any(|e| {
            let ContractEventBody::V0(body) = &e.event.body;
            body.topics
                .iter()
                .any(|v| matches!(v,ScVal::Error(cause) if *cause==expected))
        }),
        "{events:?}"
    );
}
impl Fleet {
    fn check_v1(&self) {
        assert_eq!(
            self.e
                .as_contract(&self.m, || self.e.executable_refs().get(&self.tag)),
            Some(self.v1.clone())
        );
        for (i, u) in self.users.iter().enumerate() {
            let v = self.vault(i);
            assert_eq!(v.version(), 1);
            host_failure(
                &self.e,
                v.try_sweep(u, &self.to).unwrap_err().unwrap(),
                ScError::WasmVm(ScErrorCode::MissingValue),
            );
        }
    }
    fn intact(&self) {
        for (i, u) in self.users.iter().enumerate() {
            assert_eq!(self.sac(u), D);
            assert_eq!(self.sac(&self.ids[i]), D);
            assert_eq!(self.vault(i).balance(u), D);
            assert_eq!(self.vault(i).balance(&self.to), 0);
        }
    }
    fn pending(&self) {
        let m = self.manager();
        assert_eq!(
            m.proposal(&self.tag),
            Some(Pending {
                new_hash: self.v2.clone(),
                proposed_at: 1000,
                execute_after: 1090
            })
        );
        assert_eq!(
            m.history(&self.tag),
            soroban_sdk::vec![
                &self.e,
                UpgradeRecord {
                    from_hash: BytesN::from_array(&self.e, &[0; 32]),
                    to_hash: self.v1.clone(),
                    ledger: 100,
                    timestamp: 1000
                }
            ]
        );
    }
}
#[test]
fn shared_v1() {
    let f = Fleet::new(1);
    for (i, a) in f.ids.iter().enumerate() {
        assert!(!f.ids[..i].contains(a))
    }
    f.check_v1()
}
#[test]
fn deposit() {
    Fleet::new(2).intact()
}
#[test]
fn pinned() {
    Fleet::new(3).pending()
}
#[test]
fn early() {
    let f = Fleet::new(3);
    f.e.ledger().set_timestamp(1089);
    assert_eq!(
        f.manager().try_execute(&f.tag),
        Err(Ok(err(TimelockNotElapsed)))
    );
    f.pending();
    f.intact();
    f.check_v1()
}
#[test]
fn admin_auth() {
    let f = Fleet::new(1);
    let m = f.manager();
    assert_eq!(m.try_propose(&f.to, &f.tag, &f.v2), Err(Ok(err(NotAdmin))));
    host_failure(
        &f.e,
        m.mock_auths(&[])
            .try_propose(&f.admin, &f.tag, &f.v2)
            .unwrap_err()
            .unwrap(),
        ScError::Auth(ScErrorCode::InvalidAction),
    );
    f.propose(&f.v2);
    assert_eq!(m.try_cancel(&f.to, &f.tag), Err(Ok(err(NotAdmin))));
    host_failure(
        &f.e,
        m.mock_auths(&[])
            .try_cancel(&f.admin, &f.tag)
            .unwrap_err()
            .unwrap(),
        ScError::Auth(ScErrorCode::InvalidAction),
    );
    f.pending()
}
#[test]
fn restart_clock() {
    let f = Fleet::new(3);
    let m = f.manager();
    assert_eq!(
        m.mock_all_auths().try_propose(&f.admin, &f.tag, &f.v1),
        Err(Ok(err(ProposalAlreadyPending)))
    );
    f.pending();
    f.e.ledger().set_timestamp(1030);
    m.mock_all_auths().cancel(&f.admin, &f.tag);
    assert_eq!(m.proposal(&f.tag), None);
    assert_eq!(m.history(&f.tag).len(), 1);
    f.propose(&f.v2);
    assert_eq!(m.proposal(&f.tag).unwrap().execute_after, 1120);
    f.e.ledger().set_timestamp(1090);
    assert_eq!(m.try_execute(&f.tag), Err(Ok(err(TimelockNotElapsed))));
}
#[test]
fn once() {
    let f = Fleet::new(4);
    let m = f.manager();
    assert_eq!(m.try_execute(&f.tag), Err(Ok(err(NoPendingProposal))));
    let h = m.history(&f.tag);
    assert_eq!(h.len(), 2);
    assert_eq!(
        h.get(1).unwrap(),
        UpgradeRecord {
            from_hash: f.v1,
            to_hash: f.v2,
            ledger: 118,
            timestamp: 1090
        }
    );
}
#[test]
fn exit() {
    let f = Fleet::new(3);
    f.e.ledger().set_timestamp(1040);
    let c = &f.users[2];
    f.vault(2).mock_all_auths().withdraw(c, &D);
    let auth = f.e.auths();
    assert_eq!(auth.len(), 1);
    assert_eq!(&auth[0].0, c);
    assert_eq!(f.sac(c), 2 * D);
    assert_eq!(f.sac(&f.ids[2]), 0);
    assert_eq!(f.vault(2).balance(c), 0);
    f.execute(1090);
    for i in 0..2 {
        assert_eq!(f.vault(i).balance(&f.users[i]), D)
    }
    assert_eq!(f.vault(2).version(), 2);
    assert_eq!(
        f.vault(2).mock_all_auths().try_sweep(c, &f.to),
        Err(Ok(Error::from_contract_error(3)))
    );
}
#[test]
fn theft() {
    let f = Fleet::new(2);
    let v = f.vault(2);
    host_failure(
        &f.e,
        v.mock_auths(&[])
            .try_withdraw(&f.users[2], &D)
            .unwrap_err()
            .unwrap(),
        ScError::Auth(ScErrorCode::InvalidAction),
    );
    assert_eq!(
        v.mock_all_auths().try_withdraw(&f.to, &D),
        Err(Ok(Error::from_contract_error(2)))
    );
    f.intact()
}
#[test]
fn rollback() {
    let f = Fleet::new(4);
    f.propose(&f.v1);
    f.execute(1180);
    assert_eq!(f.manager().tag_state(&f.tag).version, 3);
    f.check_v1();
    f.vault(0).mock_all_auths().withdraw(&f.users[0], &D);
    assert_eq!(f.sac(&f.users[0]), 2 * D)
}
#[test]
fn events() {
    let f = Fleet::new(0);
    let m = f.manager();
    let tag = f.tag.clone();
    let salt = BytesN::from_array(&f.e, &[1; 32]);
    let events = || f.e.events().all().filter_by_contract(&f.m);
    m.mock_all_auths().publish_initial(&f.admin, &tag, &f.v1);
    assert_eq!(
        events(),
        [Published {
            tag: tag.clone(),
            wasm_hash: f.v1.clone(),
            version: 1
        }
        .to_xdr(&f.e, &f.m)]
    );
    let address = m.deploy(&tag, &salt, &f.token);
    assert_eq!(
        events(),
        [Deployed {
            address,
            salt,
            tag: tag.clone(),
            token: f.token.clone()
        }
        .to_xdr(&f.e, &f.m)]
    );
    let p = Proposed {
        tag: tag.clone(),
        new_hash: f.v2.clone(),
        proposed_at: 1000,
        execute_after: 1090,
    };
    f.propose(&f.v2);
    assert_eq!(events(), [p.to_xdr(&f.e, &f.m)]);
    m.mock_all_auths().cancel(&f.admin, &tag);
    assert_eq!(
        events(),
        [Cancelled {
            tag: tag.clone(),
            new_hash: f.v2.clone()
        }
        .to_xdr(&f.e, &f.m)]
    );
    f.propose(&f.v2);
    assert_eq!(events(), [p.to_xdr(&f.e, &f.m)]);
    f.execute(1090);
    assert_eq!(
        events(),
        [Executed {
            tag,
            from_hash: f.v1,
            to_hash: f.v2,
            version: 2,
            ledger: 118,
            timestamp: 1090
        }
        .to_xdr(&f.e, &f.m)]
    );
}
#[test]
fn no_republish() {
    for stage in [1, 3] {
        let f = Fleet::new(stage);
        assert_eq!(
            f.manager()
                .mock_all_auths()
                .try_publish_initial(&f.admin, &f.tag, &f.v2),
            Err(Ok(err(TagAlreadyExists)))
        );
        f.check_v1();
        if stage == 3 {
            f.pending()
        }
    }
}
#[test]
fn invalid_requests() {
    let f = Fleet::new(1);
    let m = f.manager();
    let s = BytesN::from_array(&f.e, &[1; 32]);
    let t = String::from_str(&f.e, "unknown");
    let list = m.instances();
    assert_eq!(
        m.try_deploy(&f.tag, &s, &f.token),
        Err(Ok(err(InstanceAlreadyDeployed)))
    );
    assert_eq!(m.try_deploy(&t, &s, &f.token), Err(Ok(err(TagNotFound))));
    assert_eq!(
        m.mock_all_auths().try_propose(&f.admin, &t, &f.v2),
        Err(Ok(err(TagNotFound)))
    );
    assert_eq!(
        m.mock_all_auths().try_propose(&f.admin, &f.tag, &f.v1),
        Err(Ok(err(NoChange)))
    );
    assert_eq!(m.instances(), list);
}
#[test]
fn bad_transfers() {
    let f = Fleet::new(2);
    let u = &f.users[0];
    let v = f.vault(0);
    for n in [0, -1] {
        assert_eq!(
            v.mock_all_auths().try_withdraw(u, &n),
            Err(Ok(Error::from_contract_error(1)))
        );
        assert_eq!(
            v.mock_all_auths().try_deposit(u, &n),
            Err(Ok(Error::from_contract_error(1)))
        );
    }
    assert_eq!(
        v.mock_all_auths().try_withdraw(u, &(D + 1)),
        Err(Ok(Error::from_contract_error(2)))
    );
    assert!(v.mock_all_auths().try_deposit(u, &(D + 1)).is_err());
    f.intact();
    f.propose(&f.v2);
    f.execute(1090);
    host_failure(
        &f.e,
        v.mock_auths(&[]).try_sweep(u, &f.to).unwrap_err().unwrap(),
        ScError::Auth(ScErrorCode::InvalidAction),
    );
    assert_eq!(
        v.mock_all_auths().try_sweep(u, &f.ids[0]),
        Err(Ok(Error::from_contract_error(5)))
    );
    f.intact()
}
#[test]
fn failed_set() {
    let f = Fleet::new(1);
    let other = Env::default();
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(
        || other.register(FleetManager, (Address::generate(&other), 0u64))
    ))
    .is_err());
    let h = BytesN::from_array(&f.e, &[42; 32]);
    f.propose(&h);
    f.e.ledger().set_timestamp(1090);
    let m = f.manager();
    assert!(m.try_execute(&f.tag).is_err());
    assert_eq!(m.proposal(&f.tag).unwrap().new_hash, h);
    f.check_v1();
    m.mock_all_auths().cancel(&f.admin, &f.tag);
    assert_eq!(m.proposal(&f.tag), None)
}
#[test]
fn independent_tags() {
    let f = Fleet::new(3);
    let t = String::from_str(&f.e, "other");
    let m = f.manager();
    m.mock_all_auths().publish_initial(&f.admin, &t, &f.v1);
    let a = m.deploy(&t, &BytesN::from_array(&f.e, &[9; 32]), &f.token);
    f.execute(1091);
    assert_eq!(f.vault(0).version(), 2);
    assert_eq!(m.current_hash(&t), f.v1);
    assert_eq!(VaultClient::new(&f.e, &a).version(), 1);
}

#[test]
fn failure_paths_preserve_state() {
    let f = Fleet::new(1);
    let m = f.manager();
    let other = String::from_str(&f.e, "other");
    // Unauthorized publish_initial on a fresh tag: host auth failure, no reference or state created.
    host_failure(
        &f.e,
        m.mock_auths(&[])
            .try_publish_initial(&f.admin, &other, &f.v1)
            .unwrap_err()
            .unwrap(),
        ScError::Auth(ScErrorCode::InvalidAction),
    );
    assert_eq!(m.try_tag_state(&other), Err(Ok(err(TagNotFound))));
    assert!(!f.e.as_contract(&f.m, || f.e.executable_refs().has(&other)));
    assert_eq!(m.instances().len(), 3);
    // Same salt under another published tag still collides with the existing instance address.
    m.mock_all_auths().publish_initial(&f.admin, &other, &f.v1);
    let s = BytesN::from_array(&f.e, &[1; 32]);
    let list = m.instances();
    assert_eq!(m.try_deploy(&other, &s, &f.token), Err(Ok(err(InstanceAlreadyDeployed))));
    assert_eq!(m.instances(), list);
    // A rejected early execute (stage 3 is proposed at t=1000, deadline 1090) changes nothing.
    let g = Fleet::new(3);
    let gm = g.manager();
    g.e.ledger().set_timestamp(1089);
    let before = gm.history(&g.tag);
    assert_eq!(gm.try_execute(&g.tag), Err(Ok(err(TimelockNotElapsed))));
    assert_eq!(gm.history(&g.tag), before);
    assert_eq!(gm.history(&g.tag).len(), 1);
    assert_eq!(
        gm.proposal(&g.tag),
        Some(Pending {
            new_hash: g.v2.clone(),
            proposed_at: 1000,
            execute_after: 1090
        })
    );
    g.intact();
    // Executing with no pending proposal fails and leaves history and balances untouched.
    let h = Fleet::new(4);
    let hm = h.manager();
    let after = hm.history(&h.tag);
    assert_eq!(hm.try_execute(&h.tag), Err(Ok(err(NoPendingProposal))));
    assert_eq!(hm.history(&h.tag), after);
    h.intact();
}
