use std::{fs, io, path::{Path, PathBuf}};

pub fn apply(root: &Path, stage: &Path, files: &[PathBuf]) -> io::Result<()> {
    let backup = stage.join(".previous");
    fs::create_dir(&backup)?;
    let mut changed = Vec::new();
    let result = (|| {
        for (index, rel) in files.iter().enumerate() {
            let target = root.join(rel);
            let parent = target.parent().unwrap();
            fs::create_dir_all(parent)?;
            if !parent.canonicalize()?.starts_with(root.canonicalize()?) {
                return Err(io::Error::other("安装目标位于目录之外"));
            }
            let old = backup.join(index.to_string());
            if target.try_exists()? {
                if !target.symlink_metadata()?.is_file() { return Err(io::Error::other("目标不是普通文件")); }
                fs::rename(&target, &old)?;
            }
            changed.push((target.clone(), old));
            fs::rename(stage.join(rel), target)?;
        }
        Ok(())
    })();
    if result.is_err() {
        let mut failed = false;
        for (target, old) in changed.into_iter().rev() {
            if old.exists() {
                failed |= fs::rename(old, target).is_err();
            } else if target.exists() {
                failed |= fs::remove_file(target).is_err();
            }
        }
        if failed { return Err(io::Error::other("部分文件回滚失败，请保留暂存目录")); }
    }
    result
}

#[test]
fn rollback_on_missing_second_file() {
    let root = std::env::current_exe().unwrap().parent().unwrap().join(format!("autologin-replace-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let stage = root.join("stage");
    fs::create_dir(&stage).unwrap();
    fs::write(root.join("a"), "old").unwrap();
    fs::write(stage.join("a"), "new").unwrap();
    assert!(apply(&root, &stage, &["a".into(), "b".into()]).is_err());
    assert_eq!(fs::read(root.join("a")).unwrap(), b"old");
    fs::remove_dir_all(root).unwrap();
}
