package kz.remiel

import android.Manifest.permission.*
import android.annotation.SuppressLint
import android.bluetooth.*
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

internal class ObdUnavailable(message: String) : IOException(message)

internal class ObdTransport(private val context: Context) : AutoCloseable {
    private val sppUuid = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb")
    private val cccd = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    private val lock = Object()
    private val buffer = StringBuilder()
    @Volatile private var socket: BluetoothSocket? = null
    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var characteristic: BluetoothGattCharacteristic? = null
    @Volatile private var pendingWrite: CompletableFuture<Unit>? = null
    @Volatile private var failure: IOException? = null
    private val allowed by lazy {
        val values = JSONArray(context.assets.open("agent/obd-allowlist.json").bufferedReader().use { it.readText() })
        (0 until values.length()).mapTo(HashSet()) { values.getString(it).uppercase() }
    }

    @SuppressLint("MissingPermission")
    private fun adapter(): BluetoothAdapter {
        if (Build.VERSION.SDK_INT >= 31 && !context.hasPermission(BLUETOOTH_CONNECT)) {
            throw SecurityException("Bluetooth connect permission required")
        }
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter
            ?: throw ObdUnavailable("Bluetooth unavailable")
        if (!adapter.isEnabled) throw ObdUnavailable("Bluetooth disabled")
        return adapter
    }

    @SuppressLint("MissingPermission")
    fun bonded(): JSArray = JSArray(adapter().bondedDevices.map(::describe))

    @SuppressLint("MissingPermission")
    private fun describe(device: BluetoothDevice, name: String? = null) = JSObject()
        .put("address", device.address).put("name", name ?: runCatching { device.name }.getOrNull() ?: JSONObject.NULL)

    @SuppressLint("MissingPermission")
    fun scan(timeoutMs: Long, serviceUuid: String?): JSArray {
        val service = serviceUuid?.let(UUID::fromString)
        if (Build.VERSION.SDK_INT >= 31 && !context.hasPermission(BLUETOOTH_SCAN) ||
            Build.VERSION.SDK_INT < 31 && !context.hasPermission(ACCESS_FINE_LOCATION)) {
            throw SecurityException("BLE scan permission required")
        }
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            throw ObdUnavailable("BLE unavailable")
        }
        // Scan is allowed with BLUETOOTH_SCAN alone on Android 12+.
        val radio = context.getSystemService(BluetoothManager::class.java)?.adapter
        val scanner = radio?.bluetoothLeScanner ?: throw ObdUnavailable("BLE unavailable or disabled")
        val devices = LinkedHashMap<String, JSObject>()
        val done = CompletableFuture<Unit>()
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) = synchronized(devices) {
                devices[result.device.address] = describe(result.device, result.scanRecord?.deviceName)
            }
            override fun onScanFailed(errorCode: Int) {
                done.completeExceptionally(IOException("BLE scan failed ($errorCode)"))
            }
        }
        val filter = service?.let { listOf(ScanFilter.Builder().setServiceUuid(android.os.ParcelUuid(it)).build()) }.orEmpty()
        scanner.startScan(filter, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_POWER).build(), callback)
        try {
            done.get(timeoutMs.coerceIn(1_000, 20_000), TimeUnit.MILLISECONDS)
        } catch (_: java.util.concurrent.TimeoutException) {
            // The requested scan window elapsed.
        } finally {
            runCatching { scanner.stopScan(callback) }
        }
        return synchronized(devices) { JSArray(devices.values.toList()) }
    }

    @SuppressLint("MissingPermission")
    fun open(options: JSONObject) {
        close()
        failure = null
        val device = adapter().getRemoteDevice(options.getString("address"))
        try {
            when (options.getString("kind")) {
                "spp" -> {
                    val uuid = if (options.has("uuid")) UUID.fromString(options.getString("uuid")) else sppUuid
                    val connection = device.createRfcommSocketToServiceRecord(uuid)
                    socket = connection
                    // Closing the socket unblocks Android's blocking connect/read calls.
                    val connect = CompletableFuture<Unit>()
                    Thread({
                        try { connection.connect(); connect.complete(Unit) }
                        catch (e: Exception) { connect.completeExceptionally(e) }
                    }, "remiel-spp-connect").start()
                    connect.get(12, TimeUnit.SECONDS)
                    Thread({ readSocket(connection) }, "remiel-spp-reader").start()
                }
                "ble" -> openBle(device, options)
                else -> throw IllegalArgumentException("Expected spp or ble")
            }
        } catch (e: Exception) {
            close()
            throw e
        }
    }

    private fun readSocket(connection: BluetoothSocket) {
        try {
            val input = connection.inputStream
            val bytes = ByteArray(256)
            while (socket === connection) {
                val count = input.read(bytes)
                if (count < 0) throw IOException("Bluetooth disconnected")
                if (socket === connection) receive(bytes.copyOf(count))
            }
        } catch (e: IOException) {
            if (socket === connection) fail(e)
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun openBle(device: BluetoothDevice, options: JSONObject) {
        val serviceUuid = UUID.fromString(options.getString("serviceUuid"))
        val writeUuid = UUID.fromString(options.getString("writeUuid"))
        val notifyUuid = UUID.fromString(options.getString("notifyUuid"))
        val ready = CompletableFuture<BluetoothGattCharacteristic>()
        var writer: BluetoothGattCharacteristic? = null
        val callback = object : BluetoothGattCallback() {
            private fun problem(connection: BluetoothGatt, reason: String) {
                val error = IOException(reason)
                ready.completeExceptionally(error)
                if (gatt === connection) fail(error)
            }
            override fun onConnectionStateChange(connection: BluetoothGatt, status: Int, state: Int) {
                when {
                    status != BluetoothGatt.GATT_SUCCESS || state == BluetoothProfile.STATE_DISCONNECTED ->
                        problem(connection, "BLE disconnected ($status)")
                    state == BluetoothProfile.STATE_CONNECTED && !connection.discoverServices() ->
                        problem(connection, "BLE discovery rejected")
                }
            }

            override fun onServicesDiscovered(connection: BluetoothGatt, status: Int) {
                val service = connection.getService(serviceUuid)
                val tx = service?.getCharacteristic(writeUuid)
                val rx = service?.getCharacteristic(notifyUuid)
                val descriptor = rx?.getDescriptor(cccd)
                if (status != BluetoothGatt.GATT_SUCCESS || tx == null || rx == null || descriptor == null) {
                    problem(connection, "BLE UART service or characteristic unavailable")
                    return
                }
                if (tx.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) == 0) {
                    problem(connection, "BLE characteristic is not writable")
                    return
                }
                writer = tx
                val value = when {
                    rx.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0 -> BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                    rx.properties and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0 -> BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
                    else -> { problem(connection, "BLE characteristic cannot notify"); return }
                }
                if (!connection.setCharacteristicNotification(rx, true)) {
                    problem(connection, "BLE notifications rejected")
                    return
                }
                val started = if (Build.VERSION.SDK_INT >= 33) {
                    connection.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS
                } else {
                    descriptor.value = value
                    connection.writeDescriptor(descriptor)
                }
                if (!started) problem(connection, "BLE CCCD write rejected")
            }

            override fun onDescriptorWrite(connection: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
                val tx = writer
                if (descriptor.uuid == cccd && status == BluetoothGatt.GATT_SUCCESS && tx != null) ready.complete(tx)
                else problem(connection, "BLE CCCD write failed ($status)")
            }

            override fun onCharacteristicWrite(connection: BluetoothGatt, target: BluetoothGattCharacteristic, status: Int) {
                if (gatt !== connection || target.uuid != writeUuid) return
                if (status == BluetoothGatt.GATT_SUCCESS) pendingWrite?.complete(Unit)
                else pendingWrite?.completeExceptionally(IOException("BLE write failed ($status)"))
            }

            override fun onCharacteristicChanged(connection: BluetoothGatt, source: BluetoothGattCharacteristic, value: ByteArray) {
                if (gatt === connection && source.uuid == notifyUuid) receive(value)
            }

            override fun onCharacteristicChanged(connection: BluetoothGatt, source: BluetoothGattCharacteristic) {
                if (Build.VERSION.SDK_INT < 33 && gatt === connection && source.uuid == notifyUuid) {
                    source.value?.let(::receive)
                }
            }
        }
        gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            ?: throw IOException("BLE connection unavailable")
        characteristic = ready.get(15, TimeUnit.SECONDS)
    }

    private fun receive(bytes: ByteArray) = synchronized(lock) {
        if (buffer.length + bytes.size > 16_384) {
            fail(IOException("OBD response exceeds buffer"))
        } else {
            buffer.append(bytes.toString(Charsets.US_ASCII))
            lock.notifyAll()
        }
    }

    private fun fail(error: IOException) = synchronized(lock) {
        failure = error
        pendingWrite?.completeExceptionally(error)
        lock.notifyAll()
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun write(ascii: String) {
        val command = ascii.removeSuffix("\r").uppercase()
        require(ascii.endsWith("\r") && command in allowed) { "Only allow-listed, CR-terminated ELM commands are accepted" }
        val bytes = (command + "\r").toByteArray(Charsets.US_ASCII)
        failure?.let { throw it }
        val rfcomm = socket
        if (rfcomm != null) {
            rfcomm.outputStream.write(bytes)
            rfcomm.outputStream.flush()
            return
        }
        val ble = gatt ?: throw IOException("OBD disconnected")
        val tx = characteristic ?: throw IOException("BLE UART unavailable")
        val writeType = if (tx.properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0)
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT else BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        val result = CompletableFuture<Unit>()
        pendingWrite = result
        try {
            val started = if (Build.VERSION.SDK_INT >= 33) {
                ble.writeCharacteristic(tx, bytes, writeType) == BluetoothStatusCodes.SUCCESS
            } else {
                tx.writeType = writeType
                tx.value = bytes
                ble.writeCharacteristic(tx)
            }
            if (!started) throw IOException("BLE write rejected")
            result.get(5, TimeUnit.SECONDS)
        } catch (e: Exception) {
            close()
            throw e
        } finally { pendingWrite = null }
    }

    fun readUntil(delimiter: String, timeoutMs: Long): String {
        require(delimiter.isNotEmpty() && delimiter.length <= 8) { "Invalid delimiter" }
        val end = android.os.SystemClock.elapsedRealtime() + timeoutMs.coerceIn(1, 30_000)
        synchronized(lock) {
            while (true) {
                failure?.let { throw it }
                if (socket == null && gatt == null) throw IOException("OBD disconnected")
                val offset = buffer.indexOf(delimiter)
                if (offset >= 0) {
                    val count = offset + delimiter.length
                    return buffer.substring(0, count).also { buffer.delete(0, count) }
                }
                val left = end - android.os.SystemClock.elapsedRealtime()
                if (left <= 0) {
                    close()
                    throw IOException("OBD read timed out")
                }
                lock.wait(left)
            }
        }
    }

    @SuppressLint("MissingPermission")
    override fun close() {
        val previousSocket = socket
        val previousGatt = gatt
        socket = null
        gatt = null
        characteristic = null
        fail(IOException("OBD disconnected"))
        runCatching { previousSocket?.close() }
        runCatching { previousGatt?.close() }
        synchronized(lock) { buffer.setLength(0) }
    }
}

@CapacitorPlugin(name = "ObdTransport")
class ObdTransportPlugin : Plugin() {
    private val transport by lazy { ObdTransport(context.applicationContext) }
    private val worker = Executors.newSingleThreadExecutor()

    @PluginMethod fun getBondedDevices(call: PluginCall) = submit(call) {
        call.resolve(JSObject().put("devices", transport.bonded()))
    }
    @PluginMethod fun scan(call: PluginCall) = submit(call) {
        call.resolve(JSObject().put("devices", transport.scan(call.getInt("timeoutMs", 5_000)!!.toLong(), call.getString("serviceUuid"))))
    }
    @PluginMethod fun open(call: PluginCall) = submit(call) { transport.open(call.data); call.resolve() }
    @PluginMethod fun write(call: PluginCall) = submit(call) {
        transport.write(call.getString("ascii") ?: throw IllegalArgumentException("Missing ascii"))
        call.resolve()
    }
    @PluginMethod fun readUntil(call: PluginCall) = submit(call) {
        val delimiter = call.getString("delimiter") ?: throw IllegalArgumentException("Missing delimiter")
        val timeout = call.getInt("timeoutMs", 2_000)!!.toLong()
        call.resolve(JSObject().put("ascii", transport.readUntil(delimiter, timeout)))
    }
    @PluginMethod fun close(call: PluginCall) = submit(call) { transport.close(); call.resolve() }
    private fun submit(call: PluginCall, operation: () -> Unit) {
        worker.execute {
            try { operation() }
            catch (e: SecurityException) { call.reject(e.message, "PERMISSION_DENIED", e) }
            catch (e: ObdUnavailable) { call.reject(e.message, "UNAVAILABLE", e) }
            catch (e: Exception) { call.reject(e.message ?: "Bluetooth operation failed", "OBD_ERROR", e) }
        }
    }
    override fun handleOnDestroy() { worker.shutdownNow(); transport.close() }
}
