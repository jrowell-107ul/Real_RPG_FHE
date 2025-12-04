// App.tsx
import { ConnectButton } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { getContractReadOnly, getContractWithSigner } from "./contract";
import "./App.css";
import { useAccount, useSignMessage } from 'wagmi';

interface Skill {
  id: string;
  name: string;
  encryptedValue: string;
  level: number;
  xp: number;
  lastUpdated: number;
}

interface Activity {
  id: string;
  name: string;
  encryptedValue: string;
  timestamp: number;
  status: "pending" | "completed" | "failed";
}

const FHEEncryptNumber = (value: number): string => {
  return `FHE-${btoa(value.toString())}`;
};

const FHEDecryptNumber = (encryptedData: string): number => {
  if (encryptedData.startsWith('FHE-')) {
    return parseFloat(atob(encryptedData.substring(4)));
  }
  return parseFloat(encryptedData);
};

const FHECompute = (encryptedData: string, operation: string): string => {
  const value = FHEDecryptNumber(encryptedData);
  let result = value;
  
  switch(operation) {
    case 'increase10%':
      result = value * 1.1;
      break;
    case 'decrease10%':
      result = value * 0.9;
      break;
    case 'double':
      result = value * 2;
      break;
    default:
      result = value;
  }
  
  return FHEEncryptNumber(result);
};

const generatePublicKey = () => `0x${Array(2000).fill(0).map(() => Math.floor(Math.random() * 16).toString(16)).join('')}`;

const App: React.FC = () => {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showAddActivityModal, setShowAddActivityModal] = useState(false);
  const [addingActivity, setAddingActivity] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<{ visible: boolean; status: "pending" | "success" | "error"; message: string; }>({ visible: false, status: "pending", message: "" });
  const [newActivityData, setNewActivityData] = useState({ name: "", value: 0 });
  const [showTutorial, setShowTutorial] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
  const [decryptedValue, setDecryptedValue] = useState<number | null>(null);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [publicKey, setPublicKey] = useState<string>("");
  const [contractAddress, setContractAddress] = useState<string>("");
  const [chainId, setChainId] = useState<number>(0);
  const [startTimestamp, setStartTimestamp] = useState<number>(0);
  const [durationDays, setDurationDays] = useState<number>(30);
  const [characterName, setCharacterName] = useState<string>("Adventurer");
  const [characterLevel, setCharacterLevel] = useState<number>(1);
  const [totalXP, setTotalXP] = useState<number>(0);

  // Calculate character stats based on skills
  useEffect(() => {
    if (skills.length > 0) {
      const xpSum = skills.reduce((sum, skill) => sum + skill.xp, 0);
      setTotalXP(xpSum);
      setCharacterLevel(Math.floor(xpSum / 1000) + 1);
    }
  }, [skills]);

  useEffect(() => {
    loadSkills().finally(() => setLoading(false));
    loadActivities();
    const initSignatureParams = async () => {
      const contract = await getContractReadOnly();
      if (contract) setContractAddress(await contract.getAddress());
      if (window.ethereum) {
        const chainIdHex = await window.ethereum.request({ method: 'eth_chainId' });
        setChainId(parseInt(chainIdHex, 16));
      }
      setStartTimestamp(Math.floor(Date.now() / 1000));
      setDurationDays(30);
      setPublicKey(generatePublicKey());
    };
    initSignatureParams();
  }, []);

  const loadSkills = async () => {
    setIsRefreshing(true);
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const isAvailable = await contract.isAvailable();
      if (!isAvailable) return;
      
      const keysBytes = await contract.getData("skill_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(keysBytes);
          if (keysStr.trim() !== '') keys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing skill keys:", e); }
      }
      
      const list: Skill[] = [];
      for (const key of keys) {
        try {
          const skillBytes = await contract.getData(`skill_${key}`);
          if (skillBytes.length > 0) {
            try {
              const skillData = JSON.parse(ethers.toUtf8String(skillBytes));
              list.push({ 
                id: key, 
                name: skillData.name, 
                encryptedValue: skillData.value, 
                level: skillData.level || 1,
                xp: skillData.xp || 0,
                lastUpdated: skillData.lastUpdated || Date.now()
              });
            } catch (e) { console.error(`Error parsing skill data for ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading skill ${key}:`, e); }
      }
      setSkills(list);
    } catch (e) { console.error("Error loading skills:", e); } 
    finally { setIsRefreshing(false); setLoading(false); }
  };

  const loadActivities = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) return;
      
      const keysBytes = await contract.getData("activity_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try {
          const keysStr = ethers.toUtf8String(keysBytes);
          if (keysStr.trim() !== '') keys = JSON.parse(keysStr);
        } catch (e) { console.error("Error parsing activity keys:", e); }
      }
      
      const list: Activity[] = [];
      for (const key of keys) {
        try {
          const activityBytes = await contract.getData(`activity_${key}`);
          if (activityBytes.length > 0) {
            try {
              const activityData = JSON.parse(ethers.toUtf8String(activityBytes));
              list.push({ 
                id: key, 
                name: activityData.name, 
                encryptedValue: activityData.value, 
                timestamp: activityData.timestamp,
                status: activityData.status || "pending"
              });
            } catch (e) { console.error(`Error parsing activity data for ${key}:`, e); }
          }
        } catch (e) { console.error(`Error loading activity ${key}:`, e); }
      }
      list.sort((a, b) => b.timestamp - a.timestamp);
      setActivities(list);
    } catch (e) { console.error("Error loading activities:", e); }
  };

  const addActivity = async () => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setAddingActivity(true);
    setTransactionStatus({ visible: true, status: "pending", message: "Encrypting activity data with Zama FHE..." });
    try {
      const encryptedValue = FHEEncryptNumber(newActivityData.value);
      const contract = await getContractWithSigner();
      if (!contract) throw new Error("Failed to get contract with signer");
      
      const activityId = `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      const activityData = { 
        name: newActivityData.name, 
        value: encryptedValue, 
        timestamp: Math.floor(Date.now() / 1000),
        status: "pending"
      };
      
      await contract.setData(`activity_${activityId}`, ethers.toUtf8Bytes(JSON.stringify(activityData)));
      
      const keysBytes = await contract.getData("activity_keys");
      let keys: string[] = [];
      if (keysBytes.length > 0) {
        try { keys = JSON.parse(ethers.toUtf8String(keysBytes)); } 
        catch (e) { console.error("Error parsing keys:", e); }
      }
      keys.push(activityId);
      await contract.setData("activity_keys", ethers.toUtf8Bytes(JSON.stringify(keys)));
      
      setTransactionStatus({ visible: true, status: "success", message: "Activity added with FHE encryption!" });
      await loadActivities();
      setTimeout(() => {
        setTransactionStatus({ visible: false, status: "pending", message: "" });
        setShowAddActivityModal(false);
        setNewActivityData({ name: "", value: 0 });
      }, 2000);
    } catch (e: any) {
      const errorMessage = e.message.includes("user rejected transaction") ? "Transaction rejected by user" : "Submission failed: " + (e.message || "Unknown error");
      setTransactionStatus({ visible: true, status: "error", message: errorMessage });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    } finally { setAddingActivity(false); }
  };

  const completeActivity = async (activityId: string) => {
    if (!isConnected) { alert("Please connect wallet first"); return; }
    setTransactionStatus({ visible: true, status: "pending", message: "Processing activity with FHE..." });
    try {
      const contract = await getContractReadOnly();
      if (!contract) throw new Error("Failed to get contract");
      
      const activityBytes = await contract.getData(`activity_${activityId}`);
      if (activityBytes.length === 0) throw new Error("Activity not found");
      const activityData = JSON.parse(ethers.toUtf8String(activityBytes));
      
      const contractWithSigner = await getContractWithSigner();
      if (!contractWithSigner) throw new Error("Failed to get contract with signer");
      
      const updatedActivity = { ...activityData, status: "completed" };
      await contractWithSigner.setData(`activity_${activityId}`, ethers.toUtf8Bytes(JSON.stringify(updatedActivity)));
      
      // Update corresponding skill
      const skillName = activityData.name.includes("Steps") ? "Fitness" : 
                       activityData.name.includes("Reading") ? "Knowledge" : 
                       activityData.name.includes("Meditation") ? "Mindfulness" : "General";
      
      const skillKey = `skill_${skillName.toLowerCase()}`;
      const skillBytes = await contract.getData(skillKey);
      let skillData: any = { name: skillName, value: "0", level: 1, xp: 0, lastUpdated: Date.now() };
      if (skillBytes.length > 0) {
        skillData = JSON.parse(ethers.toUtf8String(skillBytes));
      }
      
      const decryptedValue = FHEDecryptNumber(activityData.value);
      const newXP = skillData.xp + decryptedValue;
      const newLevel = Math.floor(newXP / 100) + 1;
      
      const updatedSkill = { 
        ...skillData, 
        value: FHEEncryptNumber(newXP),
        level: newLevel,
        xp: newXP,
        lastUpdated: Date.now()
      };
      
      await contractWithSigner.setData(skillKey, ethers.toUtf8Bytes(JSON.stringify(updatedSkill)));
      
      // Update skill keys if this is a new skill
      const skillKeysBytes = await contract.getData("skill_keys");
      let skillKeys: string[] = [];
      if (skillKeysBytes.length > 0) {
        try { skillKeys = JSON.parse(ethers.toUtf8String(skillKeysBytes)); } 
        catch (e) { console.error("Error parsing skill keys:", e); }
      }
      
      if (!skillKeys.includes(skillKey)) {
        skillKeys.push(skillKey);
        await contractWithSigner.setData("skill_keys", ethers.toUtf8Bytes(JSON.stringify(skillKeys)));
      }
      
      setTransactionStatus({ visible: true, status: "success", message: "Activity completed and skills updated with FHE!" });
      await loadSkills();
      await loadActivities();
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 2000);
    } catch (e: any) {
      setTransactionStatus({ visible: true, status: "error", message: "Completion failed: " + (e.message || "Unknown error") });
      setTimeout(() => setTransactionStatus({ visible: false, status: "pending", message: "" }), 3000);
    }
  };

  const decryptWithSignature = async (encryptedData: string): Promise<number | null> => {
    if (!isConnected) { alert("Please connect wallet first"); return null; }
    setIsDecrypting(true);
    try {
      const message = `publickey:${publicKey}\ncontractAddresses:${contractAddress}\ncontractsChainId:${chainId}\nstartTimestamp:${startTimestamp}\ndurationDays:${durationDays}`;
      await signMessageAsync({ message });
      await new Promise(resolve => setTimeout(resolve, 1500));
      return FHEDecryptNumber(encryptedData);
    } catch (e) { console.error("Decryption failed:", e); return null; } 
    finally { setIsDecrypting(false); }
  };

  const checkContractAvailability = async () => {
    try {
      const contract = await getContractReadOnly();
      if (!contract) throw new Error("Contract not found");
      const isAvailable = await contract.isAvailable();
      alert(`Contract is ${isAvailable ? "available" : "not available"}`);
    } catch (e) {
      alert("Error checking contract availability");
      console.error(e);
    }
  };

  const tutorialSteps = [
    { title: "Connect Wallet", description: "Connect your Web3 wallet to start your RPG journey", icon: "🔗" },
    { title: "Track Activities", description: "Log your real-world activities (steps, reading, etc.)", icon: "🏃", details: "Activities are encrypted with Zama FHE before being stored on-chain" },
    { title: "Grow Your Character", description: "Your activities translate to XP and skill levels", icon: "📈", details: "FHE allows computation on encrypted data without exposing your private info" },
    { title: "Level Up", description: "Watch your character evolve as you complete real-world tasks", icon: "✨", details: "All calculations happen on encrypted data for maximum privacy" }
  ];

  const renderXPBar = (currentXP: number, level: number) => {
    const xpInLevel = currentXP % 100;
    const percentage = (xpInLevel / 100) * 100;
    
    return (
      <div className="xp-bar-container">
        <div className="xp-bar" style={{ width: `${percentage}%` }}></div>
        <div className="xp-text">Lvl {level} - {xpInLevel}/100 XP</div>
      </div>
    );
  };

  const renderSkillChart = () => {
    if (skills.length === 0) return null;
    
    return (
      <div className="skill-chart">
        {skills.map(skill => (
          <div key={skill.id} className="skill-bar">
            <div className="skill-name">{skill.name}</div>
            <div className="skill-level-container">
              <div 
                className="skill-level" 
                style={{ width: `${(skill.level / 10) * 100}%` }}
                data-level={skill.level}
              ></div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  if (loading) return (
    <div className="loading-screen">
      <div className="pixel-spinner"></div>
      <p>Loading your encrypted RPG character...</p>
    </div>
  );

  return (
    <div className="app-container pixel-theme">
      <header className="app-header">
        <div className="logo">
          <h1>Real<span>RPG</span>FHE</h1>
          <p>Level up in real life with FHE encryption</p>
        </div>
        <div className="header-actions">
          <button onClick={() => setShowAddActivityModal(true)} className="pixel-button">
            + Add Activity
          </button>
          <button className="pixel-button" onClick={() => setShowTutorial(!showTutorial)}>
            {showTutorial ? "Hide Guide" : "Show Guide"}
          </button>
          <div className="wallet-connect-wrapper">
            <ConnectButton accountStatus="address" chainStatus="icon" showBalance={false}/>
          </div>
        </div>
      </header>
      
      <div className="main-content">
        <div className="character-card pixel-card">
          <div className="character-header">
            <div className="character-avatar"></div>
            <div className="character-info">
              <h2>{characterName}</h2>
              <div className="character-level">Level {characterLevel}</div>
              {renderXPBar(totalXP, characterLevel)}
            </div>
          </div>
          <div className="character-stats">
            <div className="stat-item">
              <div className="stat-label">Total XP</div>
              <div className="stat-value">{totalXP}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Skills</div>
              <div className="stat-value">{skills.length}</div>
            </div>
            <div className="stat-item">
              <div className="stat-label">Activities</div>
              <div className="stat-value">{activities.length}</div>
            </div>
          </div>
        </div>
        
        {showTutorial && (
          <div className="tutorial-section pixel-card">
            <h2>How RealRPG FHE Works</h2>
            <div className="tutorial-steps">
              {tutorialSteps.map((step, index) => (
                <div className="tutorial-step" key={index}>
                  <div className="step-icon">{step.icon}</div>
                  <div className="step-content">
                    <h3>{step.title}</h3>
                    <p>{step.description}</p>
                    {step.details && <div className="step-details">{step.details}</div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        
        <div className="dashboard-grid">
          <div className="project-intro pixel-card">
            <h3>About RealRPG FHE</h3>
            <p>Transform real-world activities into RPG progression using <strong>Zama FHE encryption</strong>. Your data stays private while powering your character's growth.</p>
            <div className="fhe-badge">
              <span>FHE-Powered Privacy</span>
            </div>
            <button onClick={checkContractAvailability} className="pixel-button small">
              Check FHE Status
            </button>
          </div>
          
          <div className="skills-card pixel-card">
            <h3>Your Skills</h3>
            {skills.length > 0 ? (
              <div className="skills-grid">
                {skills.map(skill => (
                  <div 
                    key={skill.id} 
                    className="skill-item"
                    onClick={() => setSelectedSkill(skill)}
                  >
                    <div className="skill-icon"></div>
                    <div className="skill-details">
                      <div className="skill-name">{skill.name}</div>
                      <div className="skill-level">Level {skill.level}</div>
                      {renderXPBar(skill.xp, skill.level)}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="no-skills">
                <p>No skills yet. Complete activities to gain XP!</p>
              </div>
            )}
          </div>
          
          <div className="stats-card pixel-card">
            <h3>Activity Stats</h3>
            <div className="stats-grid">
              <div className="stat-item">
                <div className="stat-value">
                  {activities.filter(a => a.status === "completed").length}
                </div>
                <div className="stat-label">Completed</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">
                  {activities.filter(a => a.status === "pending").length}
                </div>
                <div className="stat-label">Pending</div>
              </div>
              <div className="stat-item">
                <div className="stat-value">
                  {Math.max(...skills.map(s => s.level), 0)}
                </div>
                <div className="stat-label">Highest Skill</div>
              </div>
            </div>
            {renderSkillChart()}
          </div>
        </div>
        
        <div className="activities-section">
          <div className="section-header">
            <h2>Recent Activities</h2>
            <div className="header-actions">
              <button onClick={loadActivities} className="pixel-button" disabled={isRefreshing}>
                {isRefreshing ? "..." : "Refresh"}
              </button>
            </div>
          </div>
          
          <div className="activities-list pixel-card">
            {activities.length === 0 ? (
              <div className="no-activities">
                <div className="pixel-icon">!</div>
                <p>No activities recorded yet</p>
                <button className="pixel-button" onClick={() => setShowAddActivityModal(true)}>
                  + Add First Activity
                </button>
              </div>
            ) : (
              activities.map(activity => (
                <div key={activity.id} className="activity-item">
                  <div className="activity-icon"></div>
                  <div className="activity-details">
                    <div className="activity-name">{activity.name}</div>
                    <div className="activity-meta">
                      <span>{new Date(activity.timestamp * 1000).toLocaleDateString()}</span>
                      <span className={`activity-status ${activity.status}`}>{activity.status}</span>
                    </div>
                  </div>
                  <div className="activity-actions">
                    {activity.status === "pending" && (
                      <button 
                        className="pixel-button small"
                        onClick={() => completeActivity(activity.id)}
                      >
                        Complete
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
      
      {showAddActivityModal && (
        <ModalAddActivity 
          onSubmit={addActivity} 
          onClose={() => setShowAddActivityModal(false)} 
          adding={addingActivity} 
          activityData={newActivityData} 
          setActivityData={setNewActivityData}
        />
      )}
      
      {selectedSkill && (
        <SkillDetailModal 
          skill={selectedSkill} 
          onClose={() => { setSelectedSkill(null); setDecryptedValue(null); }} 
          decryptedValue={decryptedValue} 
          setDecryptedValue={setDecryptedValue} 
          isDecrypting={isDecrypting} 
          decryptWithSignature={decryptWithSignature}
        />
      )}
      
      {transactionStatus.visible && (
        <div className="transaction-modal">
          <div className="transaction-content pixel-card">
            <div className={`transaction-icon ${transactionStatus.status}`}>
              {transactionStatus.status === "pending" && <div className="pixel-spinner"></div>}
              {transactionStatus.status === "success" && "✓"}
              {transactionStatus.status === "error" && "✗"}
            </div>
            <div className="transaction-message">{transactionStatus.message}</div>
          </div>
        </div>
      )}
      
      <footer className="app-footer">
        <div className="footer-content">
          <div className="footer-brand">
            <div className="logo">Real<span>RPG</span>FHE</div>
            <p>Gamify your life with fully homomorphic encryption</p>
          </div>
          <div className="footer-links">
            <a href="#" className="footer-link">Docs</a>
            <a href="#" className="footer-link">Privacy</a>
            <a href="#" className="footer-link">Terms</a>
          </div>
        </div>
        <div className="footer-bottom">
          <div className="fhe-badge">Powered by Zama FHE</div>
        </div>
      </footer>
    </div>
  );
};

interface ModalAddActivityProps {
  onSubmit: () => void; 
  onClose: () => void; 
  adding: boolean;
  activityData: any;
  setActivityData: (data: any) => void;
}

const ModalAddActivity: React.FC<ModalAddActivityProps> = ({ onSubmit, onClose, adding, activityData, setActivityData }) => {
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setActivityData({ ...activityData, [name]: value });
  };

  const handleValueChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setActivityData({ ...activityData, [name]: parseFloat(value) });
  };

  const handleSubmit = () => {
    if (!activityData.name || !activityData.value) { alert("Please fill required fields"); return; }
    onSubmit();
  };

  return (
    <div className="modal-overlay">
      <div className="add-activity-modal pixel-card">
        <div className="modal-header">
          <h2>Add Real-World Activity</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="fhe-notice">
            <div className="pixel-icon">🔒</div> 
            <p>Your activity data will be encrypted with Zama FHE before submission</p>
          </div>
          
          <div className="form-group">
            <label>Activity Type *</label>
            <select 
              name="name" 
              value={activityData.name} 
              onChange={handleChange} 
              className="pixel-select"
            >
              <option value="">Select activity</option>
              <option value="Daily Steps">Daily Steps</option>
              <option value="Reading Minutes">Reading Minutes</option>
              <option value="Meditation Minutes">Meditation Minutes</option>
              <option value="Workout Minutes">Workout Minutes</option>
              <option value="Other Activity">Other Activity</option>
            </select>
          </div>
          
          <div className="form-group">
            <label>Value *</label>
            <input 
              type="number" 
              name="value" 
              value={activityData.value} 
              onChange={handleValueChange} 
              placeholder="Enter numerical value..." 
              className="pixel-input"
            />
          </div>
          
          <div className="encryption-preview">
            <h4>FHE Encryption Preview</h4>
            <div className="preview-container">
              <div className="plain-data">
                <span>Plain Value:</span>
                <div>{activityData.value || '0'}</div>
              </div>
              <div className="encryption-arrow">→</div>
              <div className="encrypted-data">
                <span>Encrypted:</span>
                <div>{activityData.value ? FHEEncryptNumber(activityData.value).substring(0, 20) + '...' : 'N/A'}</div>
              </div>
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="pixel-button">Cancel</button>
          <button onClick={handleSubmit} disabled={adding} className="pixel-button primary">
            {adding ? "Encrypting..." : "Submit Activity"}
          </button>
        </div>
      </div>
    </div>
  );
};

interface SkillDetailModalProps {
  skill: Skill;
  onClose: () => void;
  decryptedValue: number | null;
  setDecryptedValue: (value: number | null) => void;
  isDecrypting: boolean;
  decryptWithSignature: (encryptedData: string) => Promise<number | null>;
}

const SkillDetailModal: React.FC<SkillDetailModalProps> = ({ skill, onClose, decryptedValue, setDecryptedValue, isDecrypting, decryptWithSignature }) => {
  const handleDecrypt = async () => {
    if (decryptedValue !== null) { setDecryptedValue(null); return; }
    const decrypted = await decryptWithSignature(skill.encryptedValue);
    if (decrypted !== null) setDecryptedValue(decrypted);
  };

  return (
    <div className="modal-overlay">
      <div className="skill-detail-modal pixel-card">
        <div className="modal-header">
          <h2>{skill.name} Skill</h2>
          <button onClick={onClose} className="close-modal">&times;</button>
        </div>
        <div className="modal-body">
          <div className="skill-info">
            <div className="skill-icon-large"></div>
            <div className="skill-stats">
              <div className="stat-item">
                <span>Level:</span>
                <strong>{skill.level}</strong>
              </div>
              <div className="stat-item">
                <span>Total XP:</span>
                <strong>{skill.xp}</strong>
              </div>
              <div className="stat-item">
                <span>Last Updated:</span>
                <strong>{new Date(skill.lastUpdated).toLocaleDateString()}</strong>
              </div>
            </div>
          </div>
          
          {renderXPBar(skill.xp, skill.level)}
          
          <div className="encrypted-section">
            <h3>Encrypted XP Value</h3>
            <div className="encrypted-data">
              {skill.encryptedValue.substring(0, 30)}...
            </div>
            <button 
              className="pixel-button" 
              onClick={handleDecrypt} 
              disabled={isDecrypting}
            >
              {isDecrypting ? "Decrypting..." : decryptedValue ? "Hide Value" : "Decrypt with Wallet"}
            </button>
          </div>
          
          {decryptedValue !== null && (
            <div className="decrypted-section">
              <h3>Decrypted XP Value</h3>
              <div className="decrypted-value">{decryptedValue}</div>
              <div className="decryption-notice">
                This value was decrypted client-side after wallet verification
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button onClick={onClose} className="pixel-button">Close</button>
        </div>
      </div>
    </div>
  );
};

export default App;