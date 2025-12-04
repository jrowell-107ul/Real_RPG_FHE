pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract RealRPGFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error RateLimited();
    error BatchClosed();
    error BatchNotClosed();
    error InvalidBatch();
    error InvalidState();
    error ReplayAttempt();
    error StaleWrite();
    error InvalidCooldown();
    error InvalidBatchSize();

    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused();
    event Unpaused();
    event CooldownUpdated(uint256 oldInterval, uint256 newInterval);
    event BatchSizeUpdated(uint256 oldSize, uint256 newSize);
    event BatchOpened(uint256 indexed batchId, uint256 openedAt);
    event BatchClosed(uint256 indexed batchId, uint256 closedAt);
    event ActivitySubmitted(
        address indexed user,
        uint256 indexed batchId,
        bytes32 encryptedSteps,
        bytes32 encryptedReading
    );
    event DecryptionRequested(
        uint256 indexed requestId,
        uint256 indexed batchId,
        bytes32 stateHash
    );
    event DecryptionCompleted(
        uint256 indexed requestId,
        uint256 indexed batchId,
        uint256 totalSteps,
        uint256 totalReading,
        uint256 totalScore
    );

    bool public paused;
    uint256 public cooldownInterval = 5 minutes;
    uint256 public batchSizeLimit = 100;
    uint256 public currentBatchId = 0;
    uint256 public modelVersion = 1;
    mapping(address => bool) public isProvider;
    mapping(address => uint256) public lastSubmissionAt;
    mapping(address => uint256) public lastRequestAt;
    mapping(uint256 => Batch) public batches;
    mapping(uint256 => DecryptionContext) public decryptionContexts;

    struct EncryptedActivity {
        euint32 steps;
        euint32 reading;
    }

    struct Batch {
        uint256 id;
        uint256 version;
        bool isOpen;
        uint256 activityCount;
        mapping(address => EncryptedActivity) activities;
    }

    struct DecryptionContext {
        uint256 batchId;
        uint256 modelVersion;
        bytes32 stateHash;
        bool processed;
    }

    modifier onlyOwner() {
        if (msg.sender != owner()) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier checkCooldown(address user, mapping(address => uint256) storage lastAction, string memory action) {
        if (block.timestamp < lastAction[user] + cooldownInterval) {
            revert RateLimited();
        }
        lastAction[user] = block.timestamp;
        _;
    }

    constructor() {
        isProvider[msg.sender] = true;
        currentBatchId = 1;
        _openBatch(currentBatchId);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused();
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused();
    }

    function setCooldownInterval(uint256 newInterval) external onlyOwner {
        if (newInterval == cooldownInterval) revert InvalidCooldown();
        uint256 oldInterval = cooldownInterval;
        cooldownInterval = newInterval;
        emit CooldownUpdated(oldInterval, newInterval);
    }

    function setBatchSizeLimit(uint256 newSize) external onlyOwner {
        if (newSize == batchSizeLimit) revert InvalidBatchSize();
        uint256 oldSize = batchSizeLimit;
        batchSizeLimit = newSize;
        emit BatchSizeUpdated(oldSize, newSize);
    }

    function addProvider(address provider) external onlyOwner {
        if (!isProvider[provider]) {
            isProvider[provider] = true;
            emit ProviderAdded(provider);
        }
    }

    function removeProvider(address provider) external onlyOwner {
        if (isProvider[provider]) {
            isProvider[provider] = false;
            emit ProviderRemoved(provider);
        }
    }

    function openBatch() external onlyOwner {
        currentBatchId++;
        _openBatch(currentBatchId);
    }

    function closeBatch(uint256 batchId) external onlyOwner {
        Batch storage batch = batches[batchId];
        if (batch.id != batchId) revert InvalidBatch();
        if (!batch.isOpen) revert BatchClosed();
        batch.isOpen = false;
        emit BatchClosed(batchId, block.timestamp);
    }

    function submitActivity(
        uint256 batchId,
        bytes32 encryptedSteps,
        bytes32 encryptedReading
    ) external onlyProvider whenNotPaused checkCooldown(msg.sender, lastSubmissionAt, "submission") {
        Batch storage batch = batches[batchId];
        if (batch.id != batchId) revert InvalidBatch();
        if (!batch.isOpen) revert BatchClosed();
        if (batch.activityCount >= batchSizeLimit) revert BatchClosed();

        euint32 memory steps = _initIfNeeded(euint32.wrap(encryptedSteps));
        euint32 memory reading = _initIfNeeded(euint32.wrap(encryptedReading));

        batch.activities[msg.sender] = EncryptedActivity(steps, reading);
        batch.activityCount++;

        emit ActivitySubmitted(msg.sender, batchId, encryptedSteps, encryptedReading);
    }

    function requestBatchDecryption(uint256 batchId)
        external
        onlyProvider
        whenNotPaused
        checkCooldown(msg.sender, lastRequestAt, "decryption request")
        returns (uint256 requestId)
    {
        Batch storage batch = batches[batchId];
        if (batch.id != batchId) revert InvalidBatch();
        if (batch.isOpen) revert BatchNotClosed();
        if (batch.activityCount == 0) revert InvalidBatch();

        bytes32[] memory cts = new bytes32[](2);
        euint32 memory totalStepsAcc = _initIfNeeded(euint32.wrap(0));
        euint32 memory totalReadingAcc = _initIfNeeded(euint32.wrap(0));

        for (uint256 i = 0; i < batch.activityCount; ) {
            EncryptedActivity storage activity = batch.activities[address(uint160(i))];
            totalStepsAcc = totalStepsAcc.add(activity.steps);
            totalReadingAcc = totalReadingAcc.add(activity.reading);
            unchecked { i++; }
        }

        cts[0] = FHE.toBytes32(totalStepsAcc);
        cts[1] = FHE.toBytes32(totalReadingAcc);
        bytes32 stateHash = _hashCiphertexts(cts);

        requestId = FHE.requestDecryption(cts, this.completeBatchDecryption.selector);

        decryptionContexts[requestId] = DecryptionContext({
            batchId: batchId,
            modelVersion: modelVersion,
            stateHash: stateHash,
            processed: false
        });

        emit DecryptionRequested(requestId, batchId, stateHash);
    }

    function completeBatchDecryption(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        DecryptionContext storage context = decryptionContexts[requestId];
        if (context.modelVersion != modelVersion) revert StaleWrite();
        if (context.processed) revert ReplayAttempt();

        Batch storage batch = batches[context.batchId];
        if (batch.id != context.batchId) revert InvalidBatch();

        bytes32[] memory cts = new bytes32[](2);
        euint32 memory totalStepsAcc = _initIfNeeded(euint32.wrap(0));
        euint32 memory totalReadingAcc = _initIfNeeded(euint32.wrap(0));

        for (uint256 i = 0; i < batch.activityCount; ) {
            EncryptedActivity storage activity = batch.activities[address(uint160(i))];
            totalStepsAcc = totalStepsAcc.add(activity.steps);
            totalReadingAcc = totalReadingAcc.add(activity.reading);
            unchecked { i++; }
        }

        cts[0] = FHE.toBytes32(totalStepsAcc);
        cts[1] = FHE.toBytes32(totalReadingAcc);
        bytes32 currHash = _hashCiphertexts(cts);

        if (currHash != context.stateHash) revert InvalidState();

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 totalSteps = abi.decode(cleartexts, (uint256));
        uint256 totalReading = abi.decode(cleartexts, (uint256));
        uint256 totalScore = (totalSteps + totalReading) / 1000;

        context.processed = true;
        emit DecryptionCompleted(requestId, context.batchId, totalSteps, totalReading, totalScore);
    }

    function _openBatch(uint256 batchId) internal {
        batches[batchId] = Batch({
            id: batchId,
            version: modelVersion,
            isOpen: true,
            activityCount: 0
        });
        emit BatchOpened(batchId, block.timestamp);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 x) internal pure returns (euint32) {
        return FHE.isInitialized(x) ? x : euint32.wrap(0);
    }

    function _requireInitialized(euint32 x, string memory tag) internal pure {
        if (!FHE.isInitialized(x)) revert InvalidState();
    }
}